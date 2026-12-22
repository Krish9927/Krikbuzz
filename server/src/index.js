import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { getConfig } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { seedAdmin } from './seed.js';
import { bootDemo } from './sim/demo.js';
import { disposeAllSimulators } from './sim/simulator.js';
import { attachWebSocket } from './realtime/wsServer.js';
import { createLlm, setLlm } from './ai/llm.js';
import { originMatcher } from './middleware/cors.js';
import { startKeepAlive } from './lib/keepAlive.js';
import { connectRedis } from './redis/connection.js';
import { createRedisHub } from './realtime/redisHub.js';
import { setHub } from './realtime/hub.js';
import { createRedisLeaderboard } from './redis/leaderboard.js';
import { setLeaderboardStore } from './lib/predictions.js';
import { chatLimiter } from './lib/chat.js';
import { askLimiter } from './routes/matches.js';
import { setSummaryTimeout } from './lib/summaries.js';
import { createCommentaryQueue, setCommentaryQueue } from './ai/commentary.js';

// Load the repo-root .env when present (Node 20.12+ built-in, no dotenv needed).
try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
} catch {
  // No .env file: rely on the real environment.
}

const config = getConfig();
await connectDb(config.mongodbUri);

if (await seedAdmin({ email: config.adminEmail, password: config.adminPassword })) {
  console.log(`Seeded admin ${config.adminEmail}`);
}

const llm = createLlm({
  groqApiKey: config.groqApiKey,
  groqModel: config.groqModel,
  geminiApiKey: config.geminiApiKey,
  geminiModel: config.geminiModel,
  timeoutMs: config.llmTimeoutMs,
});
setLlm(llm);
console.log(
  llm.providers.length
    ? `LLM providers: ${llm.providers.join(' -> ')}`
    : 'LLM: no API key set, using the local chat filter and commentary templates',
);
setCommentaryQueue(createCommentaryQueue());
setSummaryTimeout(config.summaryTimeoutMs);

let redis = null;
if (config.redisUrl) {
  redis = await connectRedis({ url: config.redisUrl, prefix: config.redisPrefix });
  setHub(createRedisHub(redis));
  chatLimiter.useRedis(redis);
  askLimiter.useRedis(redis);
  setLeaderboardStore(createRedisLeaderboard(redis));
  console.log(
    `Redis: hub, rate limits, leaderboard and leader lock shared (instance ${config.instanceId})`,
  );
} else {
  console.log('Redis: REDIS_URL not set, running as a single instance');
}

const sim = await bootDemo({
  intervalMs: config.ballIntervalMs,
  seed: config.simSeed,
  autostart: config.simAutostart,
  redis,
  instanceId: config.instanceId,
  leader: { ttlMs: config.leaderTtlMs, renewMs: config.leaderRenewMs },
});
console.log(`Demo simulator: ${JSON.stringify(sim.status())}`);

const allowOrigin = originMatcher(config.corsOrigins);
const server = createApp({ corsOrigins: config.corsOrigins }).listen(config.port, () => {
  console.log(`Krikbuzz server listening on http://localhost:${config.port}`);
  console.log(
    allowOrigin.configured
      ? `CORS and WebSocket origins: ${config.corsOrigins}`
      : 'CORS_ORIGINS not set: browsers must use the same origin as the API',
  );
});
const ws = attachWebSocket(server, {
  isOriginAllowed: allowOrigin.configured ? allowOrigin : null,
});
const stopKeepAlive = startKeepAlive({
  url: config.keepAliveUrl,
  intervalMs: config.keepAliveIntervalMs,
});

async function shutdown() {
  stopKeepAlive();
  server.close();
  await ws.close();
  await disposeAllSimulators(); // releases the leader lock, so another instance takes over at once
  await redis?.close();
  await disconnectDb();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
