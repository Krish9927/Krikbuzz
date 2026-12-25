# Architecture

Krikbuzz Live is one Node process (API, WebSocket hub and ball simulator), a static React client and
MongoDB. With Redis it runs as several instances. The [README](README.md) has the endpoints, settings
and details; this page explains how the parts fit together and why.

## Diagram

```mermaid
flowchart LR
  subgraph Browser
    UI[React client] --- SW[Service worker<br/>offline scorecard]
  end
  subgraph Server["Node server (one or more instances)"]
    API[REST API<br/>Express]
    WS["WebSocket hub<br/>/ws?matchId&since"]
    SIM[Ball simulator<br/>one leader]
    ING[ingestBall]
    HUB((Match channel))
    AI[AI client]
  end
  DB[(MongoDB)]
  R[(Redis, optional)]
  LLM[Groq, then Gemini]

  UI -- "auth, predictions, chat, ask" --> API
  UI <-- "balls, chat, leaderboard" --> WS
  SIM --> ING
  ING -- "1. store" --> DB
  ING -- "2. publish" --> HUB
  HUB --> WS
  API --> DB
  API -- "chat, results" --> HUB
  WS -- "missed balls" --> DB
  API --> AI --> LLM
  HUB <-. "pub/sub between instances" .-> R
  SIM -. "leader lock" .-> R
```

## Life of a ball

1. The simulator picks an outcome with a seeded random generator, from the players' skills and the
   state of the match.
2. `ingestBall` scores it with a pure function. One atomic MongoDB update saves the new state and
   takes `seq = lastSeq + 1`. The update only succeeds if `lastSeq` is still what was read, so two
   writers can never give out the same number.
3. The ball is stored **before** it is published. Anything a client hears about can be replayed.
4. The hub sends it to every socket in the match's room. It is serialised once, not once per fan.
5. Only then come the slower jobs: commentary, scoring predictions, innings summary and archive. None
   of them can delay a ball.

A ball is due every 2.6 s (`BALL_GAP_MS`). It is prepared a little early and published on time, so a
slow database does not show.

## How a reconnecting fan gets missed balls

The client remembers the highest `seq` it has and reconnects with `?since=<seq>`.

1. The socket joins the room first, in a buffering state: new live balls wait in its own queue.
2. The server sends every ball after `since`, from memory (the last 300 balls) or from MongoDB.
3. It then sends the waiting balls, skips any already sent, and switches to live.

Joining before reading the history is what closes the gap: a ball published in between is in the
queue, the history, or both, but never in neither.

## How the AI is kept from inventing stats

- **Commentary** sees only the fields of that one ball. No names, no other balls, no chat.
- **Ask the match** gets a small set of facts computed from MongoDB, and the question. The answer is
  then checked in code: if it contains a number that is not in those facts, it is thrown away and
  the fan gets a refusal. Questions the facts cannot answer are refused too.
- **Innings summaries** are checked against their facts in the same way.
- Every AI call has a timeout and a fallback without AI: template lines, answers built from the
  facts, or the local word list for chat.

## Data model

| Collection      | Holds                                                                    | Key index                                      |
| --------------- | ------------------------------------------------------------------------ | ---------------------------------------------- |
| `users`         | name, email, bcrypt hash, role, badges                                   | unique `email`                                 |
| `matches`       | teams, live state of each innings, `lastSeq`                             | `_id` (`demo`)                                 |
| `balls`         | one document per delivery, never changed later except for its commentary | unique `matchId, seq` (also serves `?since=`)  |
| `predictions`   | one per fan per over: bucket, picks, points                              | unique `matchId, cycle, innings, over, userId` |
| `chats`         | message, author, who moderated it                                        | `matchId, createdAt`; expires by itself        |
| `summaries`     | three highlights per innings                                             | unique `matchId, cycle, innings`               |
| `awards`        | top three predictors of a match                                          | unique `matchId, cycle, rank`                  |
| `matcharchives` | result, top players and board of an old match                            | one per match and cycle                        |

The demo match loops forever. Each run is a **cycle**; `seq` keeps counting across cycles, so `since`
always works. Rules such as "one prediction per fan per over" are unique indexes, so they hold even
when two requests arrive at the same moment.

## Trade-offs

| Choice                                              | Gives                                            | Costs                                                                  |
| --------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------- |
| API, sockets and simulator in one process           | Simple to deploy and to follow; fits a free plan | They share one CPU core until the server is split up                   |
| MongoDB, with the whole match state in one document | A ball is saved in one atomic write              | The leaderboard is computed from predictions (Redis keeps it when set) |
| Plain WebSockets (`ws`)                             | Small, fast, any client can connect              | Rooms, heartbeats and replay are our own code                          |
| Redis is optional                                   | Runs without it                                  | Two code paths to test                                                 |
| Results hidden until the ball's video shows them    | No spoilers                                      | The picture is 1-2 s behind the message                                |
| Old matches are deleted, a small archive is kept    | A free database never fills up                   | Balls older than the previous match cannot be replayed                 |
| Free AI plans                                       | Costs nothing                                    | About 100 requests a day per Groq model: far too few for one per ball  |

## What breaks first at 100,000 fans

These are estimates from measured numbers, not a load test at that size. The largest test so far is
50 clients on the live link.

1. **Sending the balls.** A ball message is about 1.6 KB. For 100,000 fans that is about 165 MB per
   ball. To arrive within one second it needs roughly 1.3 Gbit/s, and one Node process has to make
   100,000 socket writes on one core. The 1-second promise breaks here first.
   _Fix:_ more instances behind a load balancer, joined by Redis pub/sub (already built), at a guess
   10,000 to 20,000 sockets each. Also smaller messages: only what changed instead of the full match
   state, and compression.
2. **Everyone reconnecting at once**, after a deploy or a network drop. Each socket reads the match
   from MongoDB, and the page then loads the board, chat, summaries, archives and awards.
   _Already there:_ random reconnect delays, and replay from memory.
   _Fix:_ keep the match state in memory too, and cache those endpoints for a second or two.
3. **The end of an over.** Every prediction of the over is scored one at a time by one process.
   _Fix:_ score in bulk, in a separate worker.
4. **Chat.** One busy room sends every message to everyone: 100 messages a second would be 10 million
   sends. _Fix:_ split the chat into rooms, or show a sample.
5. **AI moderation.** The free quota ends long before this. _Fix:_ a paid plan, and the AI checks only
   the messages the word list is unsure about.
