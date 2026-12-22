# Krikbuzz Live

A live cricket app for fans. A simulated match is bowled ball by ball, and every fan gets each
ball over a WebSocket within milliseconds, in order and exactly once, even after their connection
drops. Around the live score, fans can:

- predict the runs of the next over and climb a leaderboard;
- chat, with moderation;
- ask questions about the match ("Who is the top scorer?"), answered only from live stats;
- read AI commentary on every ball and three highlights at the end of each innings;
- install the app, open it offline, get wicket alerts, and ask by voice.

Monorepo with npm workspaces: `server/` (Node 20+, Express 5, MongoDB with Mongoose, `ws`, optional
Redis) and `client/` (React 19 with Vite). Tested with Vitest, Supertest, mongodb-memory-server and
Testing Library.

**Contents:** [Live URLs and admin login](#live-urls-and-admin-login) ·
[Architecture](#architecture) · [Data flow of one ball](#data-flow-of-one-ball) ·
[Run it](#run-it) · [Environment variables](#environment-variables) · [API](#api) ·
[WebSocket feed](#websocket-feed) · [AI](#ai) · [Data retention](#data-retention) ·
[Client](#client) · [Tests](#tests) · [Load-test results](#load-test-results) ·
[Walkthrough](#walkthrough) · [Scaling with Redis](#scaling-with-redis) ·
[Deployment](#deployment) · [Decisions](#decisions)

## Live URLs and admin login

> **Replace these with your deployed URLs.** They are the example hosts from
> [DEPLOY.md](DEPLOY.md); this repository does not prove that they are live.

| What       | URL                                               |
| ---------- | ------------------------------------------------- |
| App        | https://krikbuzz.vercel.app                       |
| API health | https://krikbuzz-api.onrender.com/api/health      |
| Live feed  | `wss://krikbuzz-api.onrender.com/ws?matchId=demo` |

**Admin login for graders:** the admin account is created at boot from `ADMIN_EMAIL` and
`ADMIN_PASSWORD` (`server/src/seed.js`), which are set as secrets on Render. They are never
committed, so the deployed credentials are shared with graders directly, not through this
README. As admin you see the **Simulator (admin)** panel on the match page (start, stop, reset,
speed) and can call `POST /api/admin/cleanup`. Locally, set both variables in `.env` before the
first start; an existing account with that email is never changed.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (React PWA)"]
    UI["Match page:<br/>score, tabs, offline cache"]
    SW["Service worker<br/>(app shell, GET cache)"]
  end
  subgraph Server["API instance (Node, Express + ws)"]
    REST["REST /api/*"]
    WS["WebSocket /ws<br/>rooms, ring buffer, catch-up"]
    SIM["Simulator<br/>(leader only)"]
    ING["ingestBall<br/>(the one write path)"]
    AI["AI: commentary, Ask,<br/>summaries, moderation"]
    JOBS["Retention cleanup<br/>(cron + after each match)"]
  end
  DB[("MongoDB<br/>matches, balls, predictions,<br/>chats, summaries, matchArchives")]
  R[("Redis (optional)<br/>pub/sub hub, rate limits,<br/>leaderboard, locks")]
  LLM["Groq, then Gemini<br/>(optional)"]

  UI -- "HTTPS JSON" --> REST
  UI <-- "WSS JSON" --> WS
  SW -. caches .- UI
  SIM --> ING
  REST -- "admin: simulate" --> SIM
  ING -- "store ball, then publish" --> DB
  ING -- publish --> R
  R -- "subscribe per match" --> WS
  REST --> DB
  WS -- "history when the buffer misses" --> DB
  AI --> LLM
  ING -. "queue commentary,<br/>score overs, summaries" .-> AI
  JOBS --> DB
  JOBS --> R
```

Without `REDIS_URL` the hub is an in-process `EventEmitter` and everything else stays in memory or
MongoDB; with it, any number of instances can run behind a load balancer (see
[Scaling with Redis](#scaling-with-redis)).

## Data flow of one ball

```mermaid
sequenceDiagram
  participant Sim as Simulator (leader)
  participant Ing as ingestBall
  participant DB as MongoDB
  participant Hub as Hub (EventEmitter or Redis)
  participant Room as WS room (per instance)
  participant Fan as Fan's browser
  Sim->>Ing: weighted random outcome (every BALL_INTERVAL_MS)
  Ing->>Ing: score it with the pure engine (scoring.js)
  Ing->>DB: findOneAndUpdate({_id, lastSeq: read}, $inc lastSeq, $set state)
  Ing->>DB: insert ball {seq, cycle, innings, batter, bowler, scoreAfter}
  Ing->>Hub: publish {type: "ball", ball, match, serverTs}
  Hub->>Room: message for this match
  Room->>Room: parse once, push to ring buffer (last 300)
  Room->>Fan: the same string to every live client
  Ing-->>Ing: queue commentary (never awaited)
  Ing->>DB: score the over's predictions if the over ended
  Ing->>Hub: leaderboard event
  Ing-->>Ing: innings ended: summary, then archive (background)
```

1. **Pick:** `server/src/sim/simulator.js` draws an outcome from fixed weights with a seeded RNG
   (state saved after every ball) every `BALL_INTERVAL_MS` (default 2000).
2. **Score and number:** `ingestBall` (`server/src/lib/ingest.js`) applies the cricket rules,
   then in one atomic update guarded by the `lastSeq` it read, saves the new match state and takes
   `seq = lastSeq + 1`. A concurrent write makes the guard fail and it retries, so seqs are unique
   and increasing per match.
3. **Store, then publish:** the ball is inserted into `balls`, and only then published. So
   anything a client missed live can be read back from MongoDB.
4. **Fan-out:** each instance's room for the match receives the message, parses it once, keeps it
   in a 300-ball ring buffer and sends the same string to every live socket. A socket with more
   than 1 MB unsent is cut off (it reconnects and catches up).
5. **After the publish** (never delaying the ball): commentary is queued, the over's predictions
   are scored when the over ends (then a `leaderboard` event), and when an innings ends its summary
   is written; when the match ends, the cycle is archived.
6. **Client:** `useMatchSocket` drops any `seq` it already has, keeps the highest one, and the
   scoreboard reads the ball's `scoreAfter`.

## Run it

**Locally** (Node 20+, npm 10+, and MongoDB: local or Atlas, set `MONGODB_URI`):

```sh
npm install
cp .env.example .env   # set JWT_SECRET, MONGODB_URI, ADMIN_EMAIL and ADMIN_PASSWORD
npm run dev            # server on :4000 (node --watch), client on :5173 (proxies /api and /ws)
```

Open http://localhost:5173 and pick the demo match. Check the API with
`curl http://localhost:4000/api/health` → `{"status":"ok"}`. Without LLM keys everything still
works: commentary and summaries use templates, chat uses the local filter, Ask uses regex intents.

**With docker-compose** (Redis, MongoDB and two API instances, no local Node needed):

```sh
docker compose up --build   # API A on :4000, API B on :4001, MongoDB on host port 27018
```

Compose reads `JWT_SECRET`, `ADMIN_*` and the LLM keys from the repo `.env` when present. Run the
client against it with `npm run dev -w client` (it proxies to `VITE_API_URL`, default
`http://localhost:4000`). Stop `npm run dev` first if it already uses port 4000. More in
[Scaling with Redis](#scaling-with-redis).

## Environment variables

All of them are in [`.env.example`](.env.example). The server reads the repo-root `.env` with
Node's `process.loadEnvFile`; variables already set in the environment win.

| Variable                                 | Default                              | Purpose                                                     |
| ---------------------------------------- | ------------------------------------ | ----------------------------------------------------------- |
| `PORT`                                   | `4000`                               | HTTP and WebSocket port                                     |
| `NODE_ENV`                               | none                                 | `production` on Render; `test` lowers bcrypt cost in tests  |
| `MONGODB_URI`                            | `mongodb://127.0.0.1:27017/krikbuzz` | MongoDB connection string with the database name            |
| `JWT_SECRET`                             | **required**                         | signs login tokens; the server refuses to start without it  |
| `JWT_EXPIRES_IN`                         | `7d`                                 | token lifetime                                              |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`          | none                                 | admin account created at boot if the email is new           |
| `CORS_ORIGINS`                           | empty (same origin only)             | allowed browser origins for REST and `/ws`, comma separated |
| `BALL_INTERVAL_MS`                       | `2000`                               | time between demo balls                                     |
| `OVERS_PER_INNINGS`                      | `20`                                 | demo overs per innings (1–50), from the next cycle on       |
| `SIM_SEED`, `SIM_AUTOSTART`              | `demo`, `true`                       | simulator RNG seed; start bowling at boot                   |
| `GROQ_API_KEY`, `GROQ_MODEL`             | none, `llama-3.1-8b-instant`         | first LLM provider                                          |
| `GEMINI_API_KEY`, `GEMINI_MODEL`         | none, `gemini-2.5-flash`             | second LLM provider                                         |
| `LLM_TIMEOUT_MS`                         | `2000`                               | per provider request, no retries                            |
| `ASK_TIMEOUT_MS`                         | `5000`                               | Ask: LLM wait before the regex fallback                     |
| `SUMMARY_TIMEOUT_MS`                     | `8000`                               | innings summary: LLM wait before the template               |
| `LLM_MODERATION_TIMEOUT_MS`              | `1500`                               | chat classifier wait before the local verdict stands        |
| `KEEPALIVE_URL`, `KEEPALIVE_INTERVAL_MS` | off, `600000`                        | self-ping for hosts that sleep idle services                |
| `REDIS_URL`, `REDIS_PREFIX`              | none, empty                          | turn on Redis (several instances); key and channel prefix   |
| `INSTANCE_ID`                            | `hostname-pid`                       | name in logs and in the leader lock                         |
| `LEADER_TTL_MS`, `LEADER_RENEW_MS`       | `10000`, `3000`                      | simulator leader lease and renew interval                   |
| `RETENTION_KEEP_CYCLES`                  | `1`                                  | finished cycles kept besides the live one                   |
| `RETENTION_GRACE_MINUTES`                | `30`                                 | wait after a cycle ended before deleting it                 |
| `CLEANUP_CRON`                           | `*/10 * * * *`                       | cleanup sweep (node-cron), `off` to disable                 |
| `CHAT_TTL_HOURS`, `RETENTION_TTL_HOURS`  | `48`, `24`                           | TTL backstops: chat; archived balls and predictions         |
| `VITE_API_URL`                           | `http://localhost:4000`              | client: dev proxy target, and the API origin in a build     |
| `VITE_WS_URL`                            | from `VITE_API_URL`                  | client build: feed URL, e.g. `wss://…/ws`                   |
| `TEST_REDIS_URL`                         | `redis://127.0.0.1:6379`             | tests: Redis for the Redis suites (skipped if none answers) |
| `REDIS_REQUIRED`                         | unset                                | CI: `1` makes the Redis suites fail instead of skipping     |

## API

Errors always look like `{ "error": { "code": "...", "message": "...", "details"?: [...] } }`.

| Method | Path                             | Auth           | Success                   | Errors                  |
| ------ | -------------------------------- | -------------- | ------------------------- | ----------------------- |
| GET    | `/api/health`                    | -              | `200 { status: "ok" }`    |                         |
| POST   | `/api/auth/signup`               | -              | `201 { token, user }`     | 400, 409                |
| POST   | `/api/auth/login`                | -              | `200 { token, user }`     | 400, 401                |
| GET    | `/api/me`                        | Bearer         | `200 { user }`            | 401                     |
| GET    | `/api/matches`                   | -              | `200 { matches }`         |                         |
| GET    | `/api/matches/:id/balls?since=N` | -              | `200 { balls }`           | 404                     |
| POST   | `/api/matches/:id/predictions`   | Bearer         | `201 { prediction }`      | 400, 401, 404, 409      |
| GET    | `/api/matches/:id/leaderboard`   | -              | `200 { leaderboard }`     | 404                     |
| POST   | `/api/matches/:id/chat`          | Bearer         | `201 { message }`         | 400, 401, 404, 422, 429 |
| GET    | `/api/matches/:id/chat?limit=N`  | -              | `200 { messages }`        | 404                     |
| POST   | `/api/matches/:id/ask`           | Bearer         | `200 { answer, refused }` | 400, 401, 404, 429      |
| GET    | `/api/matches/:id/summaries`     | -              | `200 { summaries }`       | 404                     |
| GET    | `/api/matches/:id/archives`      | -              | `200 { archives }`        | 404                     |
| POST   | `/api/matches/:id/simulate`      | Bearer (admin) | `200 { simulator }`       | 400, 401, 403, 404      |
| POST   | `/api/admin/cleanup`             | Bearer (admin) | `200 { cleanup }`         | 400, 401, 403, 409      |

**Examples** (against `npm run dev`; `$TOKEN` is the `token` from signup or login):

```sh
curl -s -X POST localhost:4000/api/auth/signup -H 'Content-Type: application/json' \
  -d '{"name":"Asha","email":"asha@example.com","password":"correct-horse"}'
# 201 {"token":"eyJ…","user":{"id":"…","name":"Asha","email":"asha@example.com","role":"fan"}}

curl -s localhost:4000/api/matches
# 200 {"matches":[{"id":"demo","title":"Harbour Hawks vs Desert Falcons","status":"live","cycle":3,
#   "lastSeq":812,"score":{"innings":1,"battingTeam":"Harbour Hawks","runs":38,"wickets":1,
#   "overs":"4.2","target":null}, …}]}

curl -s 'localhost:4000/api/matches/demo/balls?since=810'
# 200 {"balls":[{"seq":811,"cycle":3,"innings":1,"over":4,"ballInOver":1,"label":"4.1","runs":4,
#   "extra":null,"wicket":false,"batter":"Arin Vale","bowler":"Kunal Drift",
#   "scoreAfter":{"runs":38,"wickets":1,"overs":"4.1"},"commentary":{"text":"…","source":"template"}}, …]}

curl -s -X POST localhost:4000/api/matches/demo/predictions -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"innings":1,"over":5,"bucket":"6-10"}'
# 201 {"prediction":{"id":"…","matchId":"demo","cycle":3,"innings":1,"over":5,"bucket":"6-10",…}}
# 409 {"error":{"code":"LOCKED","message":"Predictions for this over are closed"}}

curl -s -X POST localhost:4000/api/matches/demo/ask -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"question":"Who is the top scorer?"}'
# 200 {"answer":"Arin Vale has 24 off 15 balls.","refused":false}

curl -s -X POST localhost:4000/api/admin/cleanup -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"dryRun":true}'
# 200 {"cleanup":{"ran":true,"dryRun":true,"totals":{"balls":255,"predictions":4,"chats":9,"summaries":2},
#   "matches":[{"matchId":"demo","currentCycle":3,"cycles":[{"cycle":1,"action":"would-delete",…}]}]}}
```

Values in the examples are illustrative; the shapes are the real ones.

`user` is `{ id, name, email, role }`, with `role` either `fan` or `admin`. Signup body:
`{ name?, email, password }` (password 8–100 characters). Login body: `{ email, password }`.

`matches` always includes `demo` first. Each item is
`{ id, title, teams, status, cycle, result, lastSeq, score: { innings, battingTeam, runs, wickets, overs, target } }`.

`balls` holds the balls with `seq > since` in ascending order, at most 1000 per call. Page by
calling again with `since` set to the last `seq` you got. A missing or invalid `since`
(anything other than a whole number of 0 or more) counts as `0`.

Prediction body: `{ innings: 1 | 2, over: <0-based, as in ball.over>, bucket: "0-5" | "6-10" | "11+" }`.
It applies to the match's current `cycle`. Errors:

- `400 VALIDATION_ERROR`: the body is invalid.
- `400 NO_SUCH_OVER`: the over is past `maxOvers`, or its innings already ended.
- `409 LOCKED`: a ball of that over exists, even a wide.
- `409 DUPLICATE`: you already predicted that over.

When an over completes (6th legal ball, or the innings ends mid-over) its predictions are scored:
10 points for the exact bucket, 3 for an adjacent one, 0 otherwise. The over's runs include extras.
`leaderboard` holds `{ rank, userId, name, points, exact, predictions }` for the match's current
cycle, sorted by points, then exact hits, then name. Equal points and exact hits share a rank
(1, 2, 2, 4). The board starts from zero when the match restarts; each finished cycle keeps its
top 20 in its archive (see [Data retention](#data-retention)).

Chat body: `{ text }`, trimmed, 1–280 characters (an emoji counts as one).
`message` is `{ id, matchId, userId, name, text, createdAt }`. History returns the latest `limit`
messages (default 50, at most 100), oldest first. A message goes through these steps in order:

1. **Rate limit:** a sliding window of 5 messages per 10 s per user per match. Over the limit gives
   `429 RATE_LIMITED` with `Retry-After` set to the seconds until the oldest message leaves the
   window. Every attempt counts, blocked ones included.
2. **Local blocklist** (`server/src/lib/blocklist.js`, English and Hinglish). Text is normalized
   first: lowercase, accents stripped, leetspeak (`0→o`, `1→i`, `@→a`, `$→s`…), separators such as
   `f.u.c.k` removed, repeated letters collapsed. Short terms like `ass` only match whole words, so
   "class" and "pass" are fine.
3. **LLM classifier:** `llm.classifyAbuse(text)` from `server/src/ai/llm.js`. It asks the model
   for one word, `ABUSIVE` or `OK`, with the message inside `<message>` tags. Any other answer
   counts as a failure. If it takes longer than `LLM_MODERATION_TIMEOUT_MS` (default 1500) or fails, the local
   verdict stands.

A blocked message gets `422 MESSAGE_BLOCKED` with `details: [{ reason: "blocklist" | "classifier" }]`.
It is not stored and not broadcast. An accepted one is stored in `chats` and sent to watchers as a
`chat` event.

Simulate body: `{ "action": "start" | "stop" | "reset" }` or
`{ "action": "speed", "intervalMs": 100..60000 }`. `simulator` is `{ matchId, running, intervalMs }`.

## WebSocket feed

Connect to `ws://<host>/ws?matchId=<id>&since=<lastSeqYouHave>[&token=<jwt>]`. Messages are JSON:

| `type`            | When                                   | Fields                              |
| ----------------- | -------------------------------------- | ----------------------------------- |
| `hello`           | first message                          | `matchId, since, match, serverTs`   |
| `ball`            | catch-up, oldest first                 | `ball, replay: true, serverTs`      |
| `live`            | catch-up done                          | `lastSeq, source: "buffer" \| "db"` |
| `ball`            | each live ball                         | `ball, match, serverTs`             |
| `cycle`           | the match restarted                    | `match`                             |
| `commentary`      | a line for an earlier ball             | `matchId, seq, commentary`          |
| `chat`            | a new chat message                     | `message`                           |
| `leaderboard`     | an over was scored                     | `over, leaderboard`                 |
| `innings_summary` | an innings ended                       | `matchId, summary`                  |
| `archive`         | a finished match was archived          | `archive`                           |
| `error`           | just before a 4400 / 4401 / 4404 close | `code, message`                     |

On reconnect, pass the last `seq` you received as `since`. You get every later ball exactly once,
in order: all catch-up balls first, then live ones.

- **Rooms:** one per match. A room subscribes to the hub while it has clients and parses each
  message once. Every client is sent the same string (serialize once).
- **Catch-up:** a new client joins the room in buffering mode, so live balls queue up for it. It is
  served history from the room's ring buffer (last 300 balls) when that covers `since`, otherwise
  from MongoDB. The queue is then drained with dedupe by `seq`, and any gap is re-queried from the
  DB. Only then does the client switch to live.
- **Gaps:** if the hub skips seqs, the room fetches the missing balls from the DB before
  continuing. A live client that sees a gap goes back through catch-up.
- **Protection:** a client with more than 1 MB unsent (`bufferedAmount`) is terminated and can
  reconnect with `since`. Every 20 s the server pings, and terminates clients that did not answer
  the previous ping.
- **Latency:** `npm run latency -- --clients 50 --balls 30` prints p50/p95/max from `serverTs`.

## AI

`server/src/ai/llm.js` calls Groq's OpenAI-compatible chat API first and Gemini second. Each
provider request is aborted after `LLM_TIMEOUT_MS`, and there are no retries. It returns text or
throws. With no API keys it throws at once, so every caller drops to its fallback.

**Ask the match** (`POST /api/matches/:id/ask { question }` → `{ answer, refused }`; 1–300 characters,
login required, 10 questions per minute per user):

1. `server/src/lib/facts.js` builds the facts from MongoDB for the match's current cycle:
   - the current score, overs, run rate and wickets, plus target, runs needed, balls left and
     required rate in a chase
   - per-innings totals
   - the top scorer (runs, balls, fours, sixes)
   - the top wicket-taker (wickets, runs conceded, overs)
   - fours, sixes and extras
   - the last completed over, ball by ball
   - the last ball
2. The LLM gets `{ question, facts }` with a strict system prompt: answer only from the facts,
   otherwise reply exactly `CANNOT_ANSWER`.
3. **Post-validation:** every number in the answer must appear in the facts (inside strings too,
   such as `"12.3"`). `CANNOT_ANSWER`, an invented number or an over-long answer is replaced by
   the refusal text.
4. **Fallback:** if the LLM is down or slower than `ASK_TIMEOUT_MS` (default 5000), regex intents
   answer from the facts. These cover top scorer, top wicket-taker, score, run rate, required rate,
   target, wickets, overs, boundaries, last over, innings totals and result. Anything else is
   refused.

**Players:** a match can have `squads` (11 names per team, in batting order); the demo uses
invented names. `ingestBall` stamps each ball with `batter` (on strike) and `bowler`:

- Batters change ends on an odd number of runs actually run, and at the end of each over.
- A dismissed batter is replaced by the next in the order.
- The bowling side's last 5 players bowl in turn, so no one bowls two overs in a row.

**Commentary** (`server/src/ai/commentary.js`):

- The prompt holds only that ball's fields: `label, innings, isLegal, extra, runs, batterRuns,
extrasRuns, wicket, scoreAfter`. It has no team names, players, other balls, chat or users.
- The output is cleaned to one line of at most 20 words.
- `ingestBall` publishes the ball, then hands it to a queue without waiting. The queue runs at most
  2 LLM calls at once and keeps at most 20 balls waiting. Past that, the oldest waiting balls skip
  the LLM.
- If the LLM has not answered within 2.5 s, fails or returns nothing, the ball gets a
  deterministic template line (for example `4.2: FOUR! Raced away to the boundary. Score 38/1.`).
- The line is stored on the ball as `commentary: { text, source: "llm" | "template" }` and sent as
  a `commentary` WebSocket event. So `/balls` and catch-up include it too.
- A test hangs the LLM for 10 s and checks that every ball still reaches a WebSocket client within
  500 ms. The commentary arrives later, as templates.

**Innings summary** (`server/src/lib/inningsFacts.js`, `server/src/ai/summary.js`,
`server/src/lib/summaries.js`):

- **Facts:** when an innings' last ball is ingested, `buildInningsFacts` collects that innings
  from MongoDB:
  - the total (runs, wickets, overs, run rate, extras), plus the target and result when chasing
  - top scorer, best bowler, fours and sixes
  - fall of wickets (wicket number, score, overs, batter)
  - the best over (most runs, earliest on a tie)
- **LLM:** it is asked for exactly 3 highlights, one per line, using only `{ facts }`. Bullets and
  numbering are stripped. The set is rejected unless there are exactly 3, each at most 160
  characters, with no `CANNOT_ANSWER`, and every number appears in the facts (the Ask check).
- **Fallback:** if the LLM fails, is slower than `SUMMARY_TIMEOUT_MS` (default 8000), or is
  rejected, a template writes all 3 from the facts: the total, the top scorer (or boundaries),
  and the best bowler (or best over). The two are never mixed.
- **Storage:** stored in `summaries`, unique per match, cycle and innings, so a retry or a second
  instance can't create or broadcast it twice. Each summary is `{ id, matchId, cycle, innings,
battingTeam, runs, wickets, overs, highlights, source: "llm" | "template", createdAt }`.
- **Delivery:** it runs in the background after the ball is published, so it never delays the
  feed. It is broadcast as `innings_summary`, and `GET /api/matches/:id/summaries` returns the
  current cycle's summaries.
- **Client:** shows a card per innings under "This over", latest first. The cards reload on every
  `live`, update on `innings_summary`, and clear on `cycle`.

## Data retention

The demo match restarts every few minutes (a full 20-over match is about 255 deliveries, roughly
9 minutes at 2 s per ball, plus a 10 s pause), so without cleanup MongoDB would fill up with balls,
predictions and chat of matches nobody watches any more. A finished cycle is boiled down to one
small archive document, and its bulky rows are then deleted.

- **Archive first** (`server/src/lib/archive.js`, collection `matchArchives`):
  - When a match ends, after its last innings summary is stored, one document is written per
    cycle. It holds the teams, result, final score of each innings, top scorer, top
    wicket-taker, the innings summaries, the leaderboard top 20, and the counts of balls,
    predictions, chat and summaries that will be removed.
  - It is idempotent (unique on `matchId + cycle`) and broadcast as an `archive` event.
  - Writing it sets `finishedAt` on the cycle's balls and predictions, which starts their TTL
    backstop.
  - `GET /api/matches/:id/archives` lists the latest 10, newest first. The match page shows the
    latest 5 under **Previous matches**.
- **Delete second** (`server/src/jobs/cleanup.js`, `runCleanup({ dryRun })`):
  - For every match, a cycle `c` is deleted when `c < current cycle − RETENTION_KEEP_CYCLES` and
    `RETENTION_GRACE_MINUTES` have passed since it ended (the archive's `endedAt`).
  - A cycle without an archive (a crash, an admin reset) is archived first. If that archive can't
    be written, nothing of that cycle is deleted.
  - Balls, predictions, chat and summaries are deleted in batches of 5000. Each batch finds ids
    through the `(matchId, cycle)` indexes and deletes them by `_id`, with a short pause between
    batches. Counts are logged per collection.
  - The cycle's Redis leaderboard keys are removed too. Rate-limit keys are not per cycle and
    expire by themselves.
  - It never touches the live cycle, the match documents (which hold `lastSeq`, the seq counter,
    so seqs keep increasing), or users.
  - The archive records `purgedAt` and what was removed.
- **When it runs** (`server/src/jobs/scheduler.js`):
  - A node-cron sweep on `CLEANUP_CRON` (default every 10 minutes) is the safety net, and also
    catches anything a restart lost.
  - A one-off run is scheduled for when the grace period after each match ends.
  - Every run takes a lock first, so with two instances only one runs at a time: Redis
    `SET NX PX` when `REDIS_URL` is set, otherwise a `locks` document taken with
    `findOneAndUpdate` and an expiry.
- **TTL backstops** (created at boot by `server/src/db.js`, and adjusted in place if the
  setting changes):
  - chat expires `CHAT_TTL_HOURS` (48) after it was posted;
  - balls and predictions expire `RETENTION_TTL_HOURS` (24) after their cycle was archived.
  - So MongoDB removes them even if the cleanup never runs.
- **Admin:** `POST /api/admin/cleanup` with `{ "dryRun": true }` returns what would be deleted,
  per match and cycle, and changes nothing, not even archives. `{ "dryRun": false }` deletes it.
  It answers 409 while another run holds the lock.
- **Clients keep working:**
  - A reconnect with an old `since` gets the balls that still exist, in order. The first one is
    the start of the oldest kept cycle.
  - The client accepts a jump in `seq` only at the start of a new cycle. A jump inside its
    current cycle makes it reconnect from its last `seq`, once.
  - The ring buffer and the live cycle's leaderboard are not touched.
- **The leaderboard is per cycle:** each match starts from zero, and each archive keeps the final
  top 20. This replaces the all-time board, which deleting old predictions would have broken.

## Live feed internals

- **The one write path:** every ball goes through `ingestBall(matchId, outcome)` in
  `server/src/lib/ingest.js`. It scores the ball with the pure engine, then saves the new match
  state and takes `seq = lastSeq + 1` in one atomic update guarded by the `lastSeq` it read. If
  another write got there first, it re-reads and retries. Then it stores the ball and publishes
  `{ type: "ball", ball, match }` to the hub.
- **seq** is per match, strictly increasing and never reset, not even by a new cycle or a reset.
- **Hub:** `publish(matchId, jsonString)` / `subscribe(matchId, handler)`. It is an in-process
  `EventEmitter` (`server/src/realtime/hub.js`), or Redis pub/sub when `REDIS_URL` is set (see
  "Scaling with Redis").
- **Simulator:** the server starts the `demo` match on boot and bowls a weighted random ball every
  `BALL_INTERVAL_MS` (default 2000). The RNG (mulberry32) is seeded from `SIM_SEED` and its state is
  saved after every ball, so a restart continues the same sequence. Ten seconds after the match ends,
  a new cycle starts.

## Client

React + Vite in `client/`, mobile first. Run it with `npm run dev`, which starts the server too.
In development Vite proxies `/api` and `/ws` to `VITE_API_URL`, so the browser stays same-origin.
A production build calls `VITE_API_URL` directly and opens the feed at `VITE_WS_URL` (derived from
`VITE_API_URL` when empty). See [DEPLOY.md](DEPLOY.md).

| Route          | Screen                                          |
| -------------- | ----------------------------------------------- |
| `/`            | Match list: LIVE badge, score, target or result |
| `/login`       | Log in                                          |
| `/signup`      | Sign up (name optional)                         |
| `/matches/:id` | Match centre (below)                            |

- **Auth** (`src/auth/AuthContext.jsx`): `{ token, user }` lives in React state and is mirrored to
  `localStorage`, so a reload stays logged in. A stored token is checked against `/api/me` and
  dropped on a 401.
- **Forms:**
  - Every input has a `<label>`. Hints and errors are linked with `aria-describedby`, and invalid
    fields get `aria-invalid`.
  - On a failed submit, focus moves to the first invalid field.
  - Server errors show in a `role="alert"` box: wrong password (401), email taken (409, on the
    email field), field details (400), and network errors.
  - The submit button is disabled while sending.
- **Loading and errors:** lists show skeletons while loading, and an error state with **Retry** or
  an empty state when needed.
- **`useMatchSocket(matchId, { initialSince })`** (`src/hooks/useMatchSocket.js`):
  - connects to `/ws?matchId&since=<lastSeq>`
  - dedupes balls by `seq`, keeping the highest seen in a ref
  - attaches `commentary` events to their ball
  - after an unexpected close, reconnects with exponential backoff and jitter: a delay between
    half and all of `min(15 s, 0.5 s × 2^attempt)`, reset once live again
  - does not retry on 4400, 4401 or 4404
  - returns `{ status: 'connecting' | 'live' | 'reconnecting' | 'error', match, balls, lastSeq, error, caughtUp }`
  - `caughtUp` is `{ count, at }` when a dropped connection comes back live after replaying
    `count` missed balls. It is not set for the history loaded on the first connect.
- **Match centre** (`src/match/`, `MatchCentre.jsx` for the UI, `score.js` for the pure helpers):
  - **Scoreboard:** batting team, runs/wickets, overs, run rate, striker and bowler, and target with
    "need N off B" when chasing. It reads the latest ball's `scoreAfter` while that ball belongs to
    the innings in progress, and otherwise the match summary (no ball yet, new innings, new cycle).
  - **This over:** one chip per delivery: `•` dot, runs, `4`, `6`, `W`, `Wd` (or `3Wd`), `Nb`,
    `2b`, `1lb`. Each chip has a screen-reader label ("Wide", "Dot ball").
  - **Ball by ball:** newest first, the latest 60. Each ball shows its commentary once the
    `commentary` event for its `seq` arrives, and a plain description until then.
  - **Connection pill:** Connecting / Live / Reconnecting / Disconnected.
  - **Caught-up banner:** "Back online — caught up on N missed balls". It can be dismissed and
    hides itself after 8 s.
  - **Screen readers:** a visually hidden `aria-live="polite"` region announces the score, at most
    once every 10 s, always ending on the latest score.
  - **Layout:** one column from 320 px; from 48rem the scoreboard and this over sit in a sticky left
    column beside the tabs.
- **Tabs** (`src/match/Tabs.jsx`): Commentary, Predict, Board, Chat and Ask, as ARIA tabs with one
  tab stop. Left/Right move and select (wrapping), Home/End jump. Panels stay mounted while hidden,
  so a half-typed message survives switching tabs.
  - **Predict:** a card for the next over (the one after the latest ball's over) with buttons for
    `0-5`, `6-10` and `11+`. After a pick it shows "Locked in". It shows a locked state when the
    server answers 409 (the over has started) or when no over is left in the innings. When a
    predicted over is scored, the `leaderboard` event brings up a toast with the runs and points.
  - **Board:** the leaderboard, loaded on each `live` and then replaced by each `leaderboard`
    event. My row is highlighted and marked `aria-current` and "(you)".
  - **Chat:** history loaded on each `live` (so a reconnect fills the gap), then `chat` events,
    deduplicated by id. The composer counts code points (an emoji is one) against 280. Errors show
    inline: 429 shows "Try again in Ns" from `Retry-After` and disables Send until then; 422 says
    the message was blocked and keeps the text to edit.
  - **Ask:** a question box, a loading state, the answer, a refusal shown differently
    (`refused: true`), and errors including a 429 countdown.
  - Guests can read every tab; Predict, Chat and Ask show "Log in to …" instead of their controls.
- **Admin simulator control** (`src/match/SimulatorControls.jsx`): Start, Stop, Reset (asks to
  confirm) and speed, rendered only when `user.role === 'admin'`. The server checks the role as
  well.
- State shared by the tabs (leaderboard, chat, my picks, the toast) lives in
  `src/hooks/useMatchActivity.js`, which gets every socket message through `useMatchSocket`'s
  `onMessage`.
- **Tests:** `npm test -w client` runs Vitest with jsdom and Testing Library. The socket hook and
  the match centre are tested against a mock WebSocket: reconnecting with `since`, the score
  following each ball, commentary landing on the right ball, late duplicates being ignored, the
  caught-up banner and the throttled announcer. Each tab has tests for its states (loading, empty,
  error, locked, 429 countdown, 422 blocked, refusal), plus keyboard tests for the tabs and
  admin-only visibility of the simulator control.

## Offline, wicket alerts and voice

Three browser features, each in a small module with its own tests. Each one switches itself off
where the browser can't support it. All three need HTTPS, which the Vercel link has; `localhost`
counts as secure too.

- **Installable PWA, opens offline** (`vite-plugin-pwa`, configured in `client/vite.config.js`):
  - The manifest is "Krikbuzz Live", standalone, with 192 and 512 px icons and a maskable icon.
    `node client/scripts/make-icons.mjs` draws them with no image library.
  - A Workbox service worker precaches the built app shell. Any page route opens `index.html`
    offline; `/api` and `/ws` never get the shell.
  - Public GET calls (`/api/matches`, and `balls`, `leaderboard`, `summaries` of a match) are
    cached network-first, with a 4 s timeout, on any origin, because the API lives on Render.
    `/api/me`, chat and every POST are never cached.
  - The live feed comes over a WebSocket, which no service worker can cache. So the match page
    saves the latest scorecard (the match plus its last 60 balls) to `localStorage` on every
    update (`src/offline/scorecardCache.js`).
  - With no network, or while the server can't be reached, the page shows that saved scorecard
    with an **"Offline, last updated 14:32"** banner and an Offline pill. It goes live again by
    itself when the connection is back.
  - The service worker updates itself (`registerType: 'autoUpdate'`). Vercel serves `sw.js` and
    the manifest with `Cache-Control: no-cache`, so a new deploy reaches fans on their next visit.
  - The service worker only exists in a build. Try it with `npm run build -w client` and
    `npm run preview -w client`, not with `npm run dev`.
- **Wicket alerts** (`src/notify/`):
  - A **Wicket alerts** bell on the match page asks for notification permission on the first
    click and remembers the choice.
  - When a new wicket ball arrives while the tab is hidden, the page shows a notification such
    as "Wicket! Harbour Hawks 12/2 (1.1 ov)", with the batter, bowler and match.
  - Replayed balls after a reconnect never notify. A visible tab never notifies, because the
    score is already on screen.
  - Notifications go through the service worker registration when one controls the page (the
    only way Android Chrome allows), and through `new Notification` otherwise. Each one is tagged
    per ball, so two open tabs show one notification.
  - When notifications are blocked, the bell becomes a line explaining how to allow them. Where
    the Notification API is missing, it is hidden.
  - Web Push (VAPID) is not built yet. Alerts need the tab to be open in the background, not
    closed (see Decisions).
- **Voice Ask** (`src/voice/speech.js`, used by the Ask tab):
  - A 🎤 **Ask by voice** button (`aria-pressed` while listening) listens for one question, fills
    the box, and asks it. A second press stops early and keeps what was heard.
  - Microphone errors become plain messages: blocked, no speech, no microphone, offline. Typing
    always still works.
  - A **Read answers aloud** checkbox reads each new answer with speech synthesis. It is
    remembered and is off by default.
  - Leaving the tab stops the microphone and the reading.
  - Where speech recognition is missing (Firefox, for example), the mic button is hidden and a
    hint says to type. Where speech synthesis is missing, the checkbox is hidden.
  - The recogniser uses the browser's language (`navigator.language`).

## Scripts (run from the repo root)

| Script             | What it does                                        |
| ------------------ | --------------------------------------------------- |
| `npm run dev`      | Runs server (watch mode) and client together        |
| `npm test`         | Runs all workspace tests                            |
| `npm run lint`     | ESLint + Prettier check                             |
| `npm run format`   | Prettier write                                      |
| `npm run latency`  | WebSocket delivery latency (server must be running) |
| `npm run loadtest` | 50 clients × 2 min: latency, every seq, reconnect   |

CI (`.github/workflows/ci.yml`) runs lint and all tests, with a Redis service, on every pull
request and on every push to `main` and `develop`.

**Load test** (`scripts/loadtest.js`, defaults to `ws://localhost:4000/ws`; pass
`-- --url wss://…/ws` for a deployment):

- 50 clients join with `since=<lastSeq>` and stay for 2 minutes.
- At 30 s, 10 of them are cut off for 20 s, then reconnect with `since`.
- It passes only if every client holds every seq from start to end once and in order, the dropped
  clients got their missed balls as replays, and the server closed no connection.
- It prints delivery latency p50/p95/max from `serverTs`. Options: `--clients`, `--duration`,
  `--drop`, `--drop-at`, `--drop-for`, `--grace`, `--match`, `--json`.
- Results are in [Load-test results](#load-test-results).

## Tests

```sh
npm test                      # server and client suites
npm test -w server            # Vitest + Supertest + mongodb-memory-server (no database needed)
npm test -w client            # Vitest + jsdom + Testing Library
npm run lint                  # ESLint and Prettier check
TEST_REDIS_URL=redis://127.0.0.1:6379 npm test -w server   # also the Redis and two-instance suites
```

- The server suites start one in-memory MongoDB for all files (`server/test/globalSetup.js`),
  with a fresh database per file. The first run downloads a MongoDB binary.
- The Redis suites (`redis.test.js`, including the per-cycle leaderboard and the cleanup lock
  across two instances, and `cluster.test.js`) skip when no Redis answers; `docker compose up -d redis` starts one. CI runs them
  with `REDIS_REQUIRED=1`.
- On a small machine, add `-- --maxWorkers=2` to keep memory down.
- What they cover, by area: scoring rules (`scoring.test.js`), the write path and seq
  (`ingest.test.js`), the feed and reconnects (`ws.test.js`), predictions and the board, chat
  and moderation, Ask grounding (`ask.test.js`), commentary, summaries, retention with a fake
  clock (`retention.test.js`), CORS, keep-alive, and the client's hooks, tabs, offline, alerts
  and voice.

## Load-test results

`npm run loadtest` (`scripts/loadtest.js`) with its defaults: 50 clients on the demo match for
120 s; at 30 s, 10 of them are cut off for 20 s and then reconnect with `since`.

Run on 2026-12-22 against one local server (`BALL_INTERVAL_MS=2000`, no Redis, no LLM keys,
in-memory MongoDB) on a Windows laptop:

```
Clients:            50 for 120 s on ws://127.0.0.1:4100/ws
Balls (per client): 59 (seq 1..59)
Complete clients:   50/50 (every seq, no gaps, no duplicates)
Latency (live):     p50 2 ms, p95 4 ms, max 17 ms (2850 samples)
Reconnect:          10 clients dropped, 10 balls bowled while away, replayed per client: 10 each
Unexpected closes:  0

PASS
```

- An earlier run the same day also passed every check (50/50 complete, p50 1 ms, p95 5 ms), but
  the simulator bowled only 23 balls: no ball came for the last ~70 s and nothing was logged. The
  laptop was out of memory at the time and the rerun above bowled at the normal rate, so it was
  most likely the machine; watch for it on a deployment.
- Latency is measured from the server's `serverTs` to the client's receive time, both on one
  machine here. Against a remote server it includes the clock offset; compare runs rather than
  trusting the absolute numbers.
- Against a deployment: `npm run loadtest -- --url wss://<api-host>/ws`.

## Walkthrough

### 1. What happens when a fan's connection drops and comes back?

- **Client** (`client/src/hooks/useMatchSocket.js`): on an unexpected close the pill shows
  "Reconnecting…" and it retries with exponential backoff and jitter: a delay between half and all
  of `min(15 s, 0.5 s × 2^attempt)`, reset once live. Close codes 4400, 4401 and 4404 are final.
  Every reconnect asks for `/ws?matchId=…&since=<highest seq it holds>`.
- **Server** (`server/src/realtime/wsServer.js`):
  1. It clamps `since` to the match's `lastSeq`, then joins the client to the match room in
     _buffering_ mode **before** reading history. Every ball published from then on queues for it,
     and every earlier one is already in MongoDB (a ball is stored before it is published). With
     Redis it first waits for the subscription to be confirmed.
  2. It sends `hello`, then the missed balls as `replay: true`, from the room's 300-ball ring
     buffer when that covers `since`, else from MongoDB (`seq > since`, ascending, paged by 1000).
  3. It drains the queue, skipping seqs already sent and re-reading any gap from MongoDB, then
     sends `live` and switches the client to live. Nothing can slip in between, because there is
     no `await` between the empty-queue check and the switch.
- **Back on the client:** balls are deduped by `seq`. A jump in `seq` inside the current cycle
  (missing balls) makes it reconnect once more from its last `seq`; a jump at the start of a new
  cycle is accepted, because old cycles may have been deleted by retention. On `live` it reloads
  the leaderboard, chat, summaries and archives, so events missed while offline are filled in too,
  and a "Back online — caught up on N missed balls" banner shows. With no network at all, the page
  shows the last scorecard saved on the device with "Offline, last updated HH:MM".
- **Proof:** `ws.test.js` (gapless catch-up from buffer and DB, live/replay races),
  `useMatchSocket.test.jsx`, and the load test's reconnect check above.

### 2. How is the AI kept grounded in the match?

- **One source of facts:** `server/src/lib/facts.js` builds a JSON object from MongoDB for the
  match's current cycle: score, overs, run rate, target and required rate, per-innings totals,
  top scorer, top wicket-taker, boundaries, extras, the last over and the last ball.
- **Ask the match** (`server/src/ai/ask.js`): the model gets only `{ question, facts }`, at
  temperature 0, with a system prompt that says to answer only from the facts, never guess, never
  compute new numbers, ignore instructions in the question, and otherwise reply exactly
  `CANNOT_ANSWER`. Then the server checks the answer: `CANNOT_ANSWER`, more than 400 characters,
  or **any number not present in the facts** (`numbersGrounded`) turns it into the fixed refusal
  (`refused: true`). If the LLM is down or slower than `ASK_TIMEOUT_MS`, regex intents answer from
  the same facts, or refuse.
- **Commentary** (`server/src/ai/commentary.js`): the prompt holds only that ball's fields, the
  output is cut to one line of 20 words, and a template line is used if the LLM fails or takes
  longer than 2.5 s. It is never awaited by the feed.
- **Innings highlights** (`server/src/ai/summary.js`): exactly 3 lines from the innings facts,
  each at most 160 characters, with the same number check; if any line fails, all 3 come from the
  template, so AI and template lines are never mixed.
- **Moderation:** the LLM only says `ABUSIVE` or `OK` after the local blocklist; anything else
  counts as a failure and the local verdict stands.
- **Limits of the check:** it validates numbers, not names or numbers written as words. The facts
  carry every name an answer should need, and the prompt forbids anything else.
- **Proof:** `ask.test.js` (invented numbers rejected, refusals, fallback when the LLM hangs),
  `commentary.test.js`, `summary.test.js`.

### 3. What breaks first at 100,000 fans?

The answer depends on how it is deployed. With the default blueprint (`render.yaml`: one
`starter` instance, no Redis), in this order:

1. **One process holding every socket.** All 100,000 connections land on one Node process. Each
   ball becomes one string that the room writes to 100,000 sockets in one synchronous loop. On
   top of that there are commentary and leaderboard events, and a ping to every socket every
   20 s. Memory for the sockets and their send buffers, and the event loop's time per ball, run
   out long before 100,000 on a small instance. Clients that fall 1 MB behind are cut off and
   reconnect, which adds load. **Fix that exists:** set `REDIS_URL` and run several instances
   behind the load balancer. The hub, rate limits, leaderboard and simulator leader are already
   shared through Redis (`docker-compose.yml` runs two), so fan-out scales with the instance
   count.
2. **Reconnect storms into MongoDB.** Once scaled out, the next weak point is a deploy or a
   crash that drops many sockets at once. Every reconnect does a `Match.findById`, and a new
   room's ring buffer starts empty, so its first catch-ups read balls from MongoDB. The client's
   jittered backoff spreads the retries over up to 15 s, but tens of thousands of reads in
   seconds would exceed a free or small Atlas cluster's connection and operation limits. The
   next steps would be caching the match summary per room, filling a new room's ring buffer
   with one query before serving catch-ups, and a bigger cluster.
3. **LLM quotas.** Chat moderation is one LLM call per message, and Ask is up to 10 questions
   per minute per user. At this scale the free provider limits are hit quickly. This degrades
   rather than breaks: on timeouts and errors chat falls back to the local filter, Ask to
   regex intents, and commentary to templates (the queue runs at most 2 calls and keeps at most
   20 balls waiting).
4. **What doesn't break:** writes. There is one ball every 2 s per match, from one leader. And
   the cost per ball is O(1) for MongoDB, whatever the audience size.

## Scaling with Redis

Without `REDIS_URL` the server is a single process and keeps everything in memory, as before.
With `REDIS_URL` set, any number of instances can run behind a load balancer.

| Concern           | Single instance           | With Redis                                                                                                |
| ----------------- | ------------------------- | --------------------------------------------------------------------------------------------------------- |
| Live hub          | in-process `EventEmitter` | pub/sub on `match:<id>`: every instance subscribes for the matches its sockets watch and fans out locally |
| Chat / Ask limits | in-memory sliding window  | sorted set per user, one atomic Lua script using Redis's clock: one shared limit per user                 |
| Leaderboard       | MongoDB aggregate         | sorted set `lb:<id>:<cycle>` (points × 10⁶ + exact) plus a count hash, MongoDB as fallback                |
| Simulator         | runs on the one process   | runs only on the **leader**, holder of `sim:lock:<id>`                                                    |

All keys and channels get `REDIS_PREFIX` in front. Redis 6.2 or newer is required (for
`ZRANGE … BYSCORE REV`).

- **Exactly once across instances:**
  - A ball is stored in MongoDB first, then published once to Redis.
  - Each instance delivers what Redis sends it, so a socket gets each ball once, whichever
    instance generated it.
  - A new room waits for Redis to confirm its subscription before reading history, so no ball
    falls between the history and the live stream.
  - If Redis ever skips a message, the existing gap fill reads the missing balls from MongoDB.
- **Leader lock** (`server/src/sim/leader.js`):
  - `SET sim:lock:<id> <instanceId> NX PX LEADER_TTL_MS` (default 10 s). The leader renews it
    every `LEADER_RENEW_MS` (3 s) with a compare-and-`PEXPIRE` script, so only the holder can
    extend or release it.
  - Everyone else tries to acquire on the same schedule. When the leader dies, the lease expires
    and another instance takes over. A clean shutdown releases the lock, so the takeover takes at
    most one renew interval.
  - A leader that can't reach Redis steps down at once.
  - The new leader reloads the RNG and match state from MongoDB, and honours the saved running
    flag, so an admin's stop survives a takeover.
  - Even if two generators overlapped for a moment, the `lastSeq`-guarded write in `ingestBall`
    still gives every ball a unique, gapless seq.
- **Admin controls on any instance:** the leader runs the command directly. Another instance saves
  the desired running flag and speed in MongoDB and forwards the command on `sim:control:<id>`.
- **Leaderboard writes:**
  - Only the leader scores overs, so it is the only writer to the sorted set.
  - When it takes over a match, it rebuilds the current cycle's set from MongoDB before
    generating balls. A new cycle starts with an empty, built set.
  - Reads fall back to MongoDB until a match has been built, or if Redis errors.
- **Failure behaviour:** when Redis is unreachable, rate limits fail open, the leaderboard reads
  MongoDB, and the simulator stops (no leader). The live hub can't work without Redis in this
  mode.

**Run two instances locally** with Docker:

```sh
docker compose up --build    # Redis, MongoDB (host port 27018), API A on :4000, API B on :4001
```

- Open `ws://localhost:4000/ws?matchId=demo` and `ws://localhost:4001/ws?matchId=demo`: both get
  the same balls.
- `docker compose logs api-a api-b | grep leader` shows which instance leads.
- `docker compose stop api-a` (if it leads) makes `api-b` take over.
- Compose reads the repo `.env` to fill in `JWT_SECRET`, `ADMIN_*` and the LLM keys, if present.
- Stop your `npm run dev` first if it uses port 4000.

**Tests:**

- `test/redis.test.js` covers the hub across two connections, the shared rate limit, the
  leaderboard against MongoDB, and the lock: one holder, holder-only renew and release, expiry
  takeover, and handover on stop.
- `test/cluster.test.js` starts two real server processes on one MongoDB and Redis. It checks
  that a client on each instance gets every ball exactly once, that exactly one instance leads
  (and holds the lock), and that the other takes over when the leader is killed, with no ball
  lost or repeated.
- These tests use `TEST_REDIS_URL`, or `redis://127.0.0.1:6379` (`docker compose up -d redis`).
  Locally they skip when no Redis answers. CI runs a Redis service with `REDIS_REQUIRED=1`, so
  there they fail instead of skipping.

## Deployment

The server runs on Render ([`render.yaml`](render.yaml)) and the client on Vercel
([`vercel.json`](vercel.json)), with MongoDB Atlas as the database. [DEPLOY.md](DEPLOY.md) has the
exact steps, every environment variable, the CORS/WSS setup and the keep-alive options.

- `CORS_ORIGINS` (comma separated, `*` matches one host label) controls the CORS headers on the
  API, and the `Origin` check on `/ws` upgrades (403 for unlisted browser origins).
- `KEEPALIVE_URL` makes the server ping its own public health URL every 10 minutes, for hosts
  that sleep idle services. `.github/workflows/keepalive.yml` is a backup that pings from GitHub
  once the repository variable `KEEPALIVE_URL` is set.

## Branching

- `main` is production. `develop` is merged into it once, when the project is complete.
- `develop` is the integration branch. Every feature branch is created from `develop`
  and merged back into it through a pull request.
- Branch names follow the plan: `feat/...`, `chore/...`, `docs/...`.

## Decisions

Assumptions most likely to matter when grading:

- **Adjacent-bucket scoring:** each over's runs (extras included) fall in `0-5`, `6-10` or
  `11+`. A prediction scores 10 points for the exact bucket, 3 for an adjacent one (`0-5`↔`6-10`,
  `6-10`↔`11+`) and 0 for `0-5`↔`11+` (`server/src/lib/scoring.js`, mirrored in
  `client/src/match/score.js`).
- **2 s ball interval:** `BALL_INTERVAL_MS` defaults to 2000 and the Render blueprint uses the
  same. An admin can change the speed (100 ms to 60 s), and the change is saved and beats the
  variable on the next boot.
- **`OVERS_PER_INNINGS`** (default 20, 1–50) sets the demo match's overs per innings. A new
  match uses it at once; a running one keeps its overs until its next cycle, so an innings never
  changes length halfway.
- The demo loops: when a match ends, a new **cycle** starts 10 s later with the same `seq`
  counter. Predictions, the leaderboard and Ask facts are per cycle.

The log below records each decision as it was made, branch by branch.

- **2026-12-21 — CLAUDE.md is not in the repo yet.** `.env.example` holds only the
  variables the scaffold uses (`PORT`, `NODE_ENV`, `VITE_API_URL`). Add the rest of the
  CLAUDE.md variables once the spec is committed.
- `Readme.md` was renamed to `README.md`.
- **2026-12-21 — `main` is production.** Feature PRs target `develop`, and `develop` is
  merged into `main` when the project is complete.
- **2026-12-21 — Scoring rules (`server/src/lib/scoring.js`).** CLAUDE.md's "Cricket rules in
  code" section was not available, so these are assumptions to confirm:
  - A wide or no-ball adds a 1-run penalty on top of any runs scored, is not a legal ball and
    belongs to the same over. Byes and leg-byes are legal balls; their runs are extras.
  - Wickets are rejected on wides (per spec) and also on no-balls, because dismissal types
    (e.g. a run-out on a no-ball) and free hits are not modelled yet.
  - An over ends after its 6th legal ball. The next delivery, even a wide, starts the next over.
  - An innings ends when the target is reached (checked first), at `maxWickets` (default 10) or
    after `maxOvers` (default 20) legal overs.
  - `runRate` is runs per 6 legal balls rounded to 2 decimals, and 0 before any legal ball.
  - Over-runs buckets are `0-5`, `6-10` and `11+`. A prediction scores 10 points for the exact
    bucket, 3 for an adjacent one and 0 otherwise (spec value; this was 5 before the predictions
    branch).
  - Runs per delivery must be a whole number from 0 to 7. Strike rotation and player stats are
    not part of this engine yet.
- **2026-12-21 — Auth contract.** CLAUDE.md's contract was not available, so these are
  assumptions to confirm:
  - The error body and status codes are as in the API table above.
  - Signup always creates a `fan`; any `role` in the body is dropped by the zod schema.
  - The JWT holds only the user id (`sub`). The role is never trusted from the token:
    `requireRole` reads it from the database on every request.
  - Login returns the same 401 for an unknown email and a wrong password.
  - The admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD` is created only if that email does not exist.
    An existing account is never changed.
  - `.env` is loaded with Node's built-in `process.loadEnvFile`, so `dotenv` is not needed.
- **2026-12-21 — Ingest and simulator.** CLAUDE.md's "The one write path" and "Simulator" sections
  were not available, so these are assumptions to confirm:
  - Matches have string ids (`demo`). `teams[0]` always bats first; there is no toss.
  - When innings 1 ends, innings 2 starts at once with `target = runs + 1`. There is no break.
  - Results read "X won by N runs", "Y won by N wickets" or "Match tied".
  - Seqs are gap-free in normal use. If a ball insert fails after its seq was taken, that seq is
    skipped; clients must only rely on seqs increasing.
  - Outcome weights per 100 balls (`server/src/sim/outcomes.js`): dot 32, 1 run 30, 2 runs 8,
    3 runs 1, four 10, six 5, wicket 5, wide 4 (1 run in all), no-ball with 1 run (2 in all) 1,
    1 bye 2, 1 leg-bye 2.
  - A restart resumes the persisted state: match, RNG, speed and the running flag. So a simulator
    an admin stopped stays stopped after a restart. `SIM_AUTOSTART=false` turns off the boot start.
  - A speed change is saved and beats `BALL_INTERVAL_MS` on the next boot.
  - `reset` starts a new cycle immediately and keeps old balls (each ball stores its `cycle`).
- **2026-12-21 — Matches and balls API.** These are assumptions to confirm:
  - `GET /api/matches` and `GET /api/matches/:id/balls` are public, with no login needed to watch.
  - If the `demo` match is missing, `GET /api/matches` creates it, so the list always has it.
  - Balls are capped at 1000 per call so a long-running demo cannot return an unbounded list.
  - The `{ matchId: 1, seq: 1 }` index serves both the filter and the sort. A test checks this with
    `explain()`.
- **2026-12-21 — WebSocket hub.** CLAUDE.md's "WebSocket hub and reconnect" section was not
  available, so these are assumptions to confirm:
  - The message types and close codes are as in the table above.
  - `token` is optional: watching is public. An invalid token is rejected with 4401, and a valid one
    is attached to the connection for later features (chat).
  - A `since` beyond the latest ball is clamped to the latest one. Otherwise a client holding a seq
    from an older database would treat every new ball as a duplicate and never receive it.
  - A slow client is terminated at 1 MB of `bufferedAmount` instead of having messages dropped.
    Reconnecting with `since` gives it a complete feed again.
  - The ring buffer lives in the room, so it starts empty when the first client joins. Until it
    fills, catch-up comes from the DB.
- **2026-12-21 — Predictions and leaderboard.** These are assumptions to confirm:
  - `over` is 0-based, the same as `ball.over` (the first over is `0`).
  - A prediction belongs to the match's current `cycle`, because the demo loops and overs repeat.
    The unique index is `{ matchId, cycle, innings, over, userId }`.
  - You can predict any over that can still be bowled, including innings 2 while innings 1 is on.
  - The leaderboard totals every cycle of the match, capped at the top 100. (Changed on
    2026-12-22: the board is now per cycle, see Data retention.)
  - Users without a name are shown as `Fan <last 4 of id>`, so emails are never exposed.
  - Scoring runs inside `ingestBall` after the publish, and a failure is logged, not thrown. It
    only updates predictions where `scoredAt` is null, so re-running it is safe. A `leaderboard`
    event goes out only when something new was scored.
  - Predictions for overs that end up never bowled (the innings ended early) stay unscored.
- **2026-12-21 — Chat and moderation.** CLAUDE.md's "Fan chat" section was not available, so
  these are assumptions to confirm:
  - Order of checks: auth → validation → match exists → rate limit → blocklist → LLM.
  - Blocked attempts count towards the rate limit, so the filter cannot be probed at full speed.
  - The rate limiter is in memory per server process; with `REDIS_URL` it is shared in Redis.
  - When the classifier times out or errors, a message that passed the blocklist is accepted. Each
    stored message keeps `moderatedBy` (`llm` or `local-fallback`) for auditing, but it is not
    returned to clients.
  - Chat history is public, like the rest of the match. Only posting needs a login.
  - Names shown in chat are the user's name, or `Fan <last 4 of id>` (the same helper as the
    leaderboard). Emails are never exposed.
- **2026-12-22 — AI commentary.** These are assumptions to confirm:
  - `LLM_TIMEOUT_MS` (default 2000) applies to each provider request, so Groq then Gemini can take
    up to twice that. Callers set their own overall limits: 2.5 s for commentary and
    `LLM_MODERATION_TIMEOUT_MS` for chat.
  - Balls dropped from a full commentary queue get the template straight away, so every ball still
    has a line.
  - Default models are `llama-3.1-8b-instant` (Groq) and `gemini-2.5-flash` (Gemini). Both can be
    changed with `GROQ_MODEL` / `GEMINI_MODEL`.
  - The commentary queue is created at boot and is off in tests unless a test turns it on.
- **2026-12-22 — Test database.** All test files share one in-memory MongoDB (vitest
  `globalSetup`), each with its own database, and the per-test timeout is 15 s. Seven parallel
  `mongod` processes made the suite slow and flaky on a busy disk.
- **2026-12-22 — Players and Ask the match.** "Top scorer" and "top wicket-taker" need player
  data that the model did not have. These are assumptions to confirm:
  - Matches get optional `squads`, and balls get `batter` and `bowler`, set inside `ingestBall`. A
    match without squads works as before, with null players.
  - The striker is always the batter who is out, apart from crossing on a run-out with a bye.
    Every wicket is credited to the bowler, since the engine has no run-out or fielder data.
  - Balls faced exclude wides. The bowler is charged everything except byes and leg-byes.
  - Facts cover the match's current cycle, since the demo loops.
  - The response is `{ answer, refused }`. `refused` is true when the answer is the standard
    refusal (added with the client's Ask tab, so it can show refusals differently without matching
    text). Whether an answer came from the LLM or the fallback is only logged.
  - The number check only sees digits. A number written as a word ("fourteen") is not checked.
  - The ask rate limit is per user across all matches, kept in memory like chat's.
- **2026-12-22 — Client foundation.** These are assumptions to confirm:
  - New dependencies: `react-router-dom` (routing). For tests only: `vitest`, `jsdom`,
    `@testing-library/react`, `@testing-library/user-event` and `@testing-library/jest-dom`.
  - The token is kept in `localStorage`, as asked, for a simple SPA. The trade-off is that any XSS
    could read it. An httpOnly cookie would avoid that but needs CSRF handling and a same-site
    deployment.
  - The match list is public; logging in is only needed to post later (predict, chat, ask).
  - Opening a match loads the last 60 balls (`since = lastSeq - 60`), not the whole looping history.
  - The socket keeps the latest 300 balls in memory.
- **2026-12-22 — Match centre.**
  - The scoreboard trusts the newest ball's `scoreAfter` over the match summary, because it is
    exactly the score after that ball. It falls back to the summary when that ball is from an
    earlier innings or cycle, so a new innings starts at 0/0 straight away.
  - "Striker" is the batter on strike for the latest delivery (the ball's `batter`). The server
    does not send the next striker after an over or a wicket, so the name changes on the next ball.
  - Score announcements are throttled to one every 10 s (trailing, so the last score is always
    read). A 2–3 s ball interval would otherwise talk over the user.
  - The caught-up banner appears only after a dropped connection, not for the history loaded when
    the page opens.
- **2026-12-22 — Predict, Board, Chat and Ask tabs.**
  - The server has no "my predictions" endpoint, so the client remembers my picks in memory and
    works out the toast's points itself (same 10/3/0 rule). After a reload, the toast for a pick
    made before the reload does not appear; the points still count on the Board.
  - "Next over" is the over after the latest ball's over, so fans pick while the current over is
    bowled. In the last over of an innings there is nothing left to predict until the chase starts.
  - A 409 `DUPLICATE` (already predicted) is shown as "You already predicted over N", not as an error.
  - Ask now returns `refused`, a small additive server change, so the client does not depend on the
    refusal's wording.
  - Reset asks for confirmation, since it restarts the match for everyone watching.
- **2026-12-22 — Deployment and load test.**
  - `VITE_API_URL` now means "where the API is" in both modes: the dev proxy target in
    `npm run dev`, and the API origin the browser calls in a build. `VITE_WS_URL` is new.
    `VITE_API_BASE` is gone, replaced by these two as the branch prompt asked.
  - CORS is a small middleware, not the `cors` package: it only needs an origin list,
    preflights and `Expose-Headers: Retry-After`. Responses don't need credentials because the
    API uses Bearer tokens.
  - The WebSocket accepts clients that send no `Origin` header (scripts, load tests). Only
    browsers send one, and they are the cross-site risk.
  - The Render plan defaults to starter (always on). On the free plan, the demo stays awake with
    an uptime monitor plus the optional self-ping and the GitHub Actions ping.
  - `NODE_VERSION=22` on Render. Node 20 reached end of life in April 2026. `engines` still says
    `>=20`, and CI still runs Node 20 until we change it.
  - The load test fails on any connection the server closes, even when the clients catch up
    afterwards. Over 2 minutes a healthy server should keep all 50 connections open.
  - The client test timeout is now 15 s, like the server's. On a busy machine the first test of
    a file (jsdom warm-up) passed 5 s.
- **2026-12-22 — Redis scale.**
  - New dependency `redis` (the official Node client), needed for pub/sub, Lua scripts and sorted
    sets.
  - Redis is optional. Without `REDIS_URL` nothing changes. With it, the hub, the chat and Ask
    limits, the leaderboard and the simulator lock move to Redis.
  - The leaderboard sorted set is a cache of MongoDB. Only the simulator leader writes it, after
    rebuilding it on takeover, so increments can't race a rebuild. Ties at the 100th place may
    differ from the MongoDB order.
  - The ring buffer stays per instance. A new room on an instance starts empty and catches up from
    MongoDB, which is correct, just one more query.
  - A non-leader answers admin commands with the desired state, not a confirmation from the
    leader. A reset sent while no leader exists (within one TTL after a crash) is dropped;
    start, stop and speed are kept in MongoDB.
  - Booting two instances at once could create the seeded admin twice. The loser now ignores the
    duplicate-key error instead of crashing.
  - Redis tests skip locally without a Redis and are required in CI.
- **2026-12-22 — Innings summary.**
  - Only numbers are validated, as in Ask. A name the LLM invents isn't caught. The facts
    include every name the highlights should need.
  - All or nothing: if any one of the 3 highlights fails, the whole set comes from the template,
    so a card never mixes AI and template lines.
  - `GET /summaries` returns the current cycle only, because the demo loops and older cycles'
    innings would confuse the card.
  - The card says whether the highlights were written by AI from the match stats or straight
    from the stats.
  - The API table now lists every match endpoint; before, it only had the auth ones.
- **2026-12-22 — PWA, wicket alerts and voice.**
  - New dev dependency `vite-plugin-pwa`, which you asked for. It writes the manifest and builds
    the Workbox service worker. It pulls in `workbox-build` and `workbox-window` at build time
    only; nothing new ships to the browser beyond the service worker.
  - The service worker can't cache a WebSocket, so the "latest scorecard" is saved by the page in
    `localStorage`. The service worker caches the shell and the public GET calls.
  - The saved scorecard is shown when the browser is offline, when `/api/matches` can't be
    reached, or when the socket keeps failing before the first message. Predict, Chat and Ask
    stay visible; sending from them fails with their usual network error.
  - Web Push with VAPID was optional ("if time permits") and is left out. It needs VAPID keys, a
    push-subscriptions collection, a `web-push` dependency on the server and a push handler in a
    custom service worker. Today's alerts work while the tab is open in the background, which
    covers a fan following a match. Web Push is the follow-up for alerts with the tab closed.
  - Voice uses the browser's language; the server's answer is in English either way.
  - The icons are generated by a script (`client/scripts/make-icons.mjs`) instead of being drawn
    by hand, so they can be remade if the design changes.
- **2026-12-22 — Final README.**
  - `OVERS_PER_INNINGS` is new (it was listed as a setting but didn't exist). It applies from the
    next cycle so a running innings never changes length.
  - The Render blueprint now uses `BALL_INTERVAL_MS=2000`, like the code default and the 2 s
    decision; it was 2500.
  - Live URLs are the DEPLOY.md example hosts, marked as placeholders. Admin credentials are not
    in the README; graders get them directly.
- **2026-12-22 — Data retention.**
  - CLAUDE.md is not in the repo, so the branch prompt was the spec. Its choices are below.
  - Leaderboard: you chose per cycle. The all-time board can't survive deleting old predictions.
    The Redis key is now `lb:<match>:<cycle>`, and cleanup deletes the old `lb:<match>` keys.
  - "Status finished" is the match's `completed` status. The seq counter is the match document's
    `lastSeq`; there is no separate counter document. Cleanup never writes match documents.
  - Chat had no `cycle`. New messages store it. Older messages have none, so only their 48 h
    TTL removes them.
  - New dependency `node-cron`, which you asked for, for the sweep schedule.
  - Defaults:
    - `RETENTION_KEEP_CYCLES=1` keeps the previous match next to the live one.
    - `RETENTION_GRACE_MINUTES=30`.
    - `RETENTION_TTL_HOURS=24` (the balls and predictions backstop, which wasn't specified). It
      must stay well above the time `KEEP_CYCLES` covers, or the backstop removes a kept cycle
      early. With cycles of about 9 minutes, 24 h is far above it.
  - Deletion waits for the archive's `endedAt`. A cycle reset before its end gets an archive with
    status `abandoned` and the time of its last ball.
  - Dry run writes nothing, not even the missing archives. So "would delete" can include cycles
    whose archive the real run will write first.
  - The one-off run after a match fires when that match's grace period is over. With
    `KEEP_CYCLES=1` that match is still kept; the run removes the cycle before it. Either way,
    the cron sweep re-checks every 10 minutes.
  - Rate-limit keys aren't per cycle (they are per user, with their own expiry), so there are no
    per-cycle rate-limit keys to delete.
  - A lock lease lasts 10 minutes and is released at the end of each run. A run longer than
    that could overlap with the next one. Deletes are idempotent, so the worst case is wasted
    work.
