import { hostname } from 'node:os';

// Reads settings from the environment. Called lazily so tests can set env vars first.
/** A whole number from the environment; 0 is allowed, anything invalid means the fallback. */
function wholeNumber(raw, fallback) {
  const n = Number(raw);
  return raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 0 ? n : fallback;
}

/**
 * Data retention settings. Separate from getConfig so db.js (and tests) can read them without
 * the secrets getConfig insists on.
 */
export function retentionConfig(env = process.env) {
  return {
    // Cycles kept besides the live one: cycle c is deleted when c < current - keepCycles.
    keepCycles: wholeNumber(env.RETENTION_KEEP_CYCLES, 1),
    graceMinutes: wholeNumber(env.RETENTION_GRACE_MINUTES, 30),
    // node-cron expression for the safety-net sweep; "off" disables it.
    cleanupCron: env.CLEANUP_CRON || '*/10 * * * *',
    chatTtlHours: wholeNumber(env.CHAT_TTL_HOURS, 48) || 48,
    // TTL backstop for balls and predictions, counted from when their cycle was archived.
    archivedTtlHours: wholeNumber(env.RETENTION_TTL_HOURS, 24) || 24,
  };
}

export const MAX_OVERS_PER_INNINGS = 50;

/** OVERS_PER_INNINGS: a whole number from 1 to 50; anything else means the default, 20. */
export function oversPerInnings(raw) {
  const n = wholeNumber(raw, 20);
  return n >= 1 && n <= MAX_OVERS_PER_INNINGS ? n : 20;
}

export function getConfig() {
  const config = {
    port: Number(process.env.PORT) || 4000,
    mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz',
    jwtSecret: process.env.JWT_SECRET,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    adminEmail: process.env.ADMIN_EMAIL,
    adminPassword: process.env.ADMIN_PASSWORD,
    ballIntervalMs: Number(process.env.BALL_INTERVAL_MS) || 2000,
    oversPerInnings: oversPerInnings(process.env.OVERS_PER_INNINGS),
    simSeed: process.env.SIM_SEED || 'demo',
    simAutostart: process.env.SIM_AUTOSTART !== 'false',
    groqApiKey: process.env.GROQ_API_KEY || undefined,
    groqModel: process.env.GROQ_MODEL || undefined,
    geminiApiKey: process.env.GEMINI_API_KEY || undefined,
    geminiModel: process.env.GEMINI_MODEL || undefined,
    llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS) || 2000,
    askTimeoutMs: Number(process.env.ASK_TIMEOUT_MS) || 5000,
    summaryTimeoutMs: Number(process.env.SUMMARY_TIMEOUT_MS) || 8000,
    llmModerationTimeoutMs: Number(process.env.LLM_MODERATION_TIMEOUT_MS) || 1500,
    corsOrigins: process.env.CORS_ORIGINS || '',
    keepAliveUrl: process.env.KEEPALIVE_URL || undefined,
    keepAliveIntervalMs: Number(process.env.KEEPALIVE_INTERVAL_MS) || 10 * 60_000,
    // Redis: shared hub, rate limits, leaderboard and simulator leader lock. Unset = one instance.
    redisUrl: process.env.REDIS_URL || undefined,
    redisPrefix: process.env.REDIS_PREFIX || '',
    instanceId: process.env.INSTANCE_ID || `${hostname()}-${process.pid}`,
    leaderTtlMs: Number(process.env.LEADER_TTL_MS) || 10_000,
    leaderRenewMs: Number(process.env.LEADER_RENEW_MS) || 3_000,
    bcryptRounds: process.env.NODE_ENV === 'test' ? 4 : 10,
    retention: retentionConfig(),
  };
  if (!config.jwtSecret) throw new Error('JWT_SECRET is not set');
  return config;
}
