# Krikbuzz Live

A live cricket app for cricket lovers. Monorepo:

- `server/` — Node 20, Express (ESM), tested with Vitest + Supertest
- `client/` — React + Vite

## Requirements

Node.js 20+, npm 10+ and MongoDB (local or Atlas; set `MONGODB_URI`). Tests use an
in-memory MongoDB, so they need no database.

## Getting started

```sh
npm install
cp .env.example .env   # set JWT_SECRET, MONGODB_URI and the admin login
npm run dev            # server on :4000, client on :5173 (proxies /api to the server)
```

Open http://localhost:5173. The page shows "API status: ok" when the server is up,
or check directly: `curl http://localhost:4000/api/health` → `{"status":"ok"}`.

## API

Errors always look like `{ "error": { "code": "...", "message": "...", "details"?: [...] } }`.

| Method | Path               | Auth   | Success                | Errors   |
| ------ | ------------------ | ------ | ---------------------- | -------- |
| GET    | `/api/health`      | -      | `200 { status: "ok" }` |          |
| POST   | `/api/auth/signup` | -      | `201 { token, user }`  | 400, 409 |
| POST   | `/api/auth/login`  | -      | `200 { token, user }`  | 400, 401 |
| GET    | `/api/me`          | Bearer | `200 { user }`         | 401      |

`user` is `{ id, name, email, role }`, with `role` either `fan` or `admin`. Signup body:
`{ name?, email, password }` (password 8–100 characters). Login body: `{ email, password }`.

## Scripts (run from the repo root)

| Script           | What it does                                 |
| ---------------- | -------------------------------------------- |
| `npm run dev`    | Runs server (watch mode) and client together |
| `npm test`       | Runs all workspace tests                     |
| `npm run lint`   | ESLint + Prettier check                      |
| `npm run format` | Prettier write                               |

CI (`.github/workflows/ci.yml`) runs lint and tests on every pull request.

## Branching

- `main` is production. `develop` is merged into it once, when the project is complete.
- `develop` is the integration branch. Every feature branch is created from `develop`
  and merged back into it through a pull request.
- Branch names follow the plan: `feat/...`, `chore/...`, `docs/...`.

## Decisions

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
    bucket, 5 for an adjacent one and 0 otherwise.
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
