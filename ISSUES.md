# Issues

## 1. `http proxy error: /api/... ECONNREFUSED` in the Vite terminal

**Status:** resolved on 2026-12-24

**Symptom:** the page loads, but `/api/me` and `/api/matches` fail with
`AggregateError [ECONNREFUSED]`.

**Cause:** Vite was working. It forwards `/api` to the backend on port 4000, and the backend was
not running:

1. `.env` sets `REDIS_URL`, so the server connects to Redis when it starts.
2. Redis runs in Docker, and Docker Desktop was still booting.
3. The server gave up after a few tries and exited with `Redis is not reachable`.
4. `node --watch` does not retry after a crash. It waits for a file change, so the server stayed
   down even after Redis was up.

**Fix:** with `NODE_ENV=development`, a missing Redis no longer stops the server. It prints a
warning and runs as a single instance without Redis. In any other environment it still exits,
because several instances without a shared Redis would each run the match simulator.

- `server/src/redis/connection.js`: `connectRedisOrNull`
- `server/src/index.js` and `server/src/config.js`: use it in development only
- `server/test/redisConnection.test.js`: tests

**Still expected:** a few of these errors can appear in the first seconds after `npm run dev`, or
while the server restarts, because Vite is ready before the backend. They stop on their own.

## If the error comes back

1. Open http://localhost:4000/api/health. `{"status":"ok"}` means the backend is up; refresh the page.
2. If it doesn't answer, read the **server** terminal. The real error is there, not in Vite's.
3. Check that MongoDB is running (port 27017). The server cannot start without it.
4. To use Redis, start Docker Desktop, then run `npm run dev:redis`.
