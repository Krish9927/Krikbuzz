# Krikbuzz Live

A live cricket match centre: ball-by-ball score and videos, predictions, leaderboard, fan chat and
"Ask the match". A simulator keeps the `demo` match running all the time, with a ball at least every
3 seconds.

**Stack:** React + Vite (PWA), Node + Express, WebSockets (`ws`), MongoDB, optional Redis, Groq and
Gemini for AI.

| Link         |                                                                     |
| ------------ | ------------------------------------------------------------------- |
| Live app     | https://krikbuzz-rust.vercel.app                                    |
| API          | https://krikbuzz-nb65.onrender.com/api/health                       |
| WebSocket    | `wss://krikbuzz-nb65.onrender.com/ws?matchId=demo&since=0`          |
| Architecture | [ARCHITECTURE.md](ARCHITECTURE.md): diagram, data model, trade-offs |
| Deployment   | [DEPLOY.md](DEPLOY.md)                                              |

## Test logins

- **Fan:** sign up in the live app with any email and a password of 8 characters or more. The address
  is not verified, so a made-up one works.
- **Admin:** the account comes from `ADMIN_EMAIL` and `ADMIN_PASSWORD` when the server first starts.
  Locally, set them in `.env`. The live admin login is not published here;
  it is shared with the evaluators separately.

## Feature status

| Requirement                         | Status  | Notes                                                                              |
| ----------------------------------- | ------- | ---------------------------------------------------------------------------------- |
| M1 Auth and roles                   | Done    | Roles are checked on the server                                                    |
| M2 Live feed and scoreboard         | Done    |                                                                                    |
| M3 Realtime and replay              | Done    | 50 clients on the live link: every ball, in order                                  |
| M4 Predictions and leaderboard      | Done    |                                                                                    |
| M5 Fan chat                         | Partial | When the free AI quota is used up, only the local word list blocks abuse           |
| M6a AI commentary                   | Partial | Every ball has a line, but a template one. The AI writes it when a fan asks for it |
| M6b Ask the match                   | Done    | Answers from the stored data, also without AI                                      |
| M7 Product quality                  | Done    |                                                                                    |
| G1 Two instances with Redis         | Done    | Tested locally and in CI; the live server is one instance                          |
| G2 Innings summary                  | Done    | A template writes it when the AI is unavailable                                    |
| Bonus: offline scorecard, voice Ask | Done    |                                                                                    |
| Bonus: wicket notifications         | Partial | Only while the site is open in a tab                                               |

## AI usage log

**Tools used to build it:** Claude Code (Anthropic's Claude Opus 5.5 and 5.6), directed by the author,
from the first features to the final fixes. The author chose the features, the look and the
priorities, supplied the videos and sounds, and tested the app in the browser.

| Area                                                    | What the AI did                                         | How it was checked                                       |
| ------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| Server: scoring, feed, replay, predictions, chat, Redis | Wrote the code and its tests                            | Unit and contract tests, two-instance tests, load test   |
| Client: match centre, stadium, toss, offline, voice     | Wrote the components and styles                         | Component tests, and by the author in the browser        |
| Audit against the brief                                 | Found a 12 s gap between balls and a missing `seq`      | Fixed, then measured again on the live link              |
| Password reset by code, email setup                     | Wrote the code, helped to find the settings that failed | Tests, and by the author on the live site                |
| README, ARCHITECTURE.md, DEPLOY.md                      | Wrote the text                                          | Numbers come from the tests and measurements named there |

Older commits name Claude as co-author. Later ones do not, but were made with the same help.

**AI inside the app:** Groq first, then Gemini, for commentary, Ask the match, chat moderation and
innings summaries. See [AI](#ai).

## Run it locally

You need Node.js 20+ and MongoDB (local or Atlas).

```sh
npm install
cp .env.example .env   # set JWT_SECRET, MONGODB_URI and the admin login
npm run dev            # server on :4000, client on :5173
```

Open http://localhost:5173. [`.env.example`](.env.example) explains every setting. Without AI keys the
app still works, with its built-in fallbacks.

| Command                     | What it does                                                 |
| --------------------------- | ------------------------------------------------------------ |
| `npm test`                  | All server and client tests (in-memory MongoDB, no setup)    |
| `npm run lint`              | ESLint and Prettier                                          |
| `npm run loadtest`          | 50 clients for 2 minutes, 10 of them cut off and reconnected |
| `npm run latency`           | Delivery time of each ball                                   |
| `docker compose up --build` | Two API instances (:4000 and :4001) with Redis and MongoDB   |

For a deployed server add `-- --url wss://<host>/ws` to `loadtest`. CI runs lint and tests on every
pull request. The Redis tests are skipped locally when no Redis is running.

## API

Errors look like `{ "error": { "code", "message", "details"? } }`. Log in with
`Authorization: Bearer <token>`. Paths under **Match** start with `/api/matches/:id`.

| Method | Path                        | Login | Body → answer                                                                    |
| ------ | --------------------------- | ----- | -------------------------------------------------------------------------------- |
| GET    | `/api/health`               | -     | `{ status: "ok" }`                                                               |
| POST   | `/api/auth/signup`          | -     | `{ name, email, password }` → `{ token, user }`                                  |
| POST   | `/api/auth/login`           | -     | `{ email, password }` → `{ token, user }`                                        |
| POST   | `/api/auth/forgot-password` | -     | `{ email }` → emails a six-digit code                                            |
| POST   | `/api/auth/reset-password`  | -     | `{ email, code, password }`                                                      |
| GET    | `/api/me`                   | Fan   | `{ user }`                                                                       |
| GET    | `/api/matches`              | -     | `{ matches }`                                                                    |
| POST   | `/api/admin/cleanup`        | Admin | `{ dryRun }` → what was, or would be, deleted                                    |
|        | **Match**                   |       |                                                                                  |
| GET    | `/balls?since=N`            | -     | `{ balls }` after `seq` N, oldest first, at most 1000                            |
| POST   | `/balls/:seq/commentary`    | Fan   | `{ commentary, problem }`, the AI line for one ball                              |
| POST   | `/predictions`              | Fan   | `{ innings, over, bucket }` → `{ prediction }`                                   |
| POST   | `/toss`                     | Fan   | `{ team }` → `{ prediction }`                                                    |
| GET    | `/leaderboard`              | -     | `{ leaderboard }`                                                                |
| GET    | `/chat?limit=N`             | -     | `{ messages }`                                                                   |
| POST   | `/chat`                     | Fan   | `{ text }` → `{ message }`                                                       |
| POST   | `/ask`                      | Fan   | `{ question }` → `{ answer, refused }`                                           |
| GET    | `/summaries`, `/archives`   | -     | Innings summaries; finished matches                                              |
| GET    | `/squad`, `/awards`         | -     | Players and conditions; last match's top predictors                              |
| POST   | `/simulate`                 | Admin | `{ action: "start" \| "stop" \| "reset" }`, or `{ action: "speed", intervalMs }` |

- **Predictions:** `over` counts from 0 and `bucket` is `0-5`, `6-10` or `11+`. The right bucket gives
  10 points and the next one 3. `409` means the over has started (`LOCKED`) or you already predicted
  it (`DUPLICATE`). A right toss call gives 5 points.
- **Chat:** 5 messages per 10 seconds (`429`), at most 280 characters. A word list and then the AI
  check for abuse (`422`).
- **Scoring:** wides and no-balls are not legal balls. The match has two innings of 20 overs.

## WebSocket

`/ws?matchId=<id>&since=<last seq>` sends JSON messages:

| `type`                         | When                                                           |
| ------------------------------ | -------------------------------------------------------------- |
| `hello`                        | First, with the match                                          |
| `ball`                         | Each ball, with `seq`; missed ones come first (`replay: true`) |
| `live`                         | All missed balls were sent                                     |
| `commentary`                   | A line for an earlier ball                                     |
| `chat`, `leaderboard`, `board` | A new message; new points                                      |
| `innings_summary`, `archive`   | An innings or a match ended                                    |
| `cycle`, `toss`                | The next match started; the toss result                        |
| `error`                        | Before the server closes with 4400, 4401 or 4404               |

`seq` always increases, also from one match to the next. After a dropped connection, reconnect with
the last `seq` you have to get every missed ball in order.

## AI

Groq is asked first, then Gemini. Every call has a timeout and a fallback, so the match never waits.

| Feature         | What the AI sees            | Without AI                                 |
| --------------- | --------------------------- | ------------------------------------------ |
| Commentary      | Only that ball's data       | A template line                            |
| Ask the match   | Facts computed from MongoDB | Built-in answers to common questions       |
| Innings summary | Facts of that innings       | Three highlights from a template           |
| Chat moderation | The message                 | The word list (English and Hinglish) alone |

- **No invented numbers:** an Ask answer or summary with a number that is not in the facts is rejected.
- **Commentary on request:** the simulator bowls 30,000+ balls a day and the free Groq plan allows
  about 100 requests. So every ball gets a template line, and the AI writes one when a fan clicks
  **AI commentary**. If the limit is reached, the page says so and keeps the template line.

## Scaling with Redis

Set `REDIS_URL` to run several instances. They then share live balls, rate limits and the leaderboard,
and one leader runs the simulator. If it dies, another takes over. Without Redis, run only one
instance per database, or the match is bowled twice.

## Data retention

When a match ends, a small archive is saved. Its balls, predictions and chat are deleted later by a job
that runs every 10 minutes and keeps the previous match (`RETENTION_*` settings). MongoDB expiry
indexes are the backstop.

## Good to know

- **Teams** are parodies with nicknames, no real names or logos. One yellow side plays one red side.
- **Results** appear when the ball's video shows them, so the score never spoils the video.
- **Changing a video:** replace it in both `client/public/clips/red` and `yellow`, then update `CLIP_MS`
  (`server/src/lib/clips.js`) and `RESULT_AT_MS` (`client/src/match/clips.js`).
- **Development database:** if `MONGODB_URI` names no database, a local server uses `krikbuzz-dev`.
- **Password reset** needs `SMTP_*` or `BREVO_API_KEY`. In development without them, the code is
  printed in the terminal.
- **Login token** is kept in `localStorage`: simple, but a script injected into the page could read it.
- **Branches:** features go into `develop`, and `develop` into `main` (production).
