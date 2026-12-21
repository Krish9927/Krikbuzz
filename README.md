# Krikbuzz Live

A live cricket app for cricket lovers. Monorepo:

- `server/` — Node 20, Express (ESM), tested with Vitest + Supertest
- `client/` — React + Vite

## Requirements

Node.js 20+ and npm 10+.

## Getting started

```sh
npm install
cp .env.example .env   # adjust values if needed
npm run dev            # server on :4000, client on :5173 (proxies /api to the server)
```

Open http://localhost:5173. The page shows "API status: ok" when the server is up,
or check directly: `curl http://localhost:4000/api/health` → `{"status":"ok"}`.

## Scripts (run from the repo root)

| Script           | What it does                                 |
| ---------------- | -------------------------------------------- |
| `npm run dev`    | Runs server (watch mode) and client together |
| `npm test`       | Runs all workspace tests                     |
| `npm run lint`   | ESLint + Prettier check                      |
| `npm run format` | Prettier write                               |

CI (`.github/workflows/ci.yml`) runs lint and tests on every pull request.

## Branching

- `main` is production. It only receives release merges from `develop`.
- `develop` is the integration branch. Every feature branch is created from `develop`
  and merged back into it through a pull request.
- Branch names follow the plan: `feat/...`, `chore/...`, `docs/...`.

## Decisions

- **2026-12-21 — CLAUDE.md is not in the repo yet.** `.env.example` holds only the
  variables the scaffold uses (`PORT`, `NODE_ENV`, `VITE_API_URL`). Add the rest of the
  CLAUDE.md variables once the spec is committed.
- `Readme.md` was renamed to `README.md`.
- **2026-12-21 — `main` is production.** Feature PRs target `develop`, and `develop` is
  merged into `main` to release.
