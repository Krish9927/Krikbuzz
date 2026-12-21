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

const sim = await bootDemo({
  intervalMs: config.ballIntervalMs,
  seed: config.simSeed,
  autostart: config.simAutostart,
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
  await disposeAllSimulators();
  await disconnectDb();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
