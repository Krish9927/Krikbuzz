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

export const isProduction = (env = process.env) => (env.NODE_ENV ?? '').trim() === 'production';

/** Local browser origins on any port, allowed by default outside production. */
export const DEV_CORS_ORIGINS = 'http://localhost:*,http://127.0.0.1:*';

/**
 * Browser origins allowed to call the API and open /ws. In production only CORS_ORIGINS counts
 * (empty = same origin only). Elsewhere localhost on any port is allowed as well, so a built
 * client (`vite preview`) or another local app works without setting anything.
 */
export function corsOrigins(env = process.env) {
  const list = (env.CORS_ORIGINS ?? '').trim();
  if (isProduction(env)) return list;
  return [DEV_CORS_ORIGINS, list].filter(Boolean).join(',');
}

/**
 * The database to use. Two servers on one database bowl the same match twice, and each sends the
 * videos of only its own balls. So a developer's machine whose URI names no database gets its own
 * (krikbuzz-dev) instead of sharing the default one with the live server. Render sets RENDER.
 */
export function databaseUri({ MONGODB_URI, NODE_ENV, RENDER } = {}) {
  if (!MONGODB_URI) return 'mongodb://127.0.0.1:27017/krikbuzz';
  const unnamed = /^(mongodb(?:\+srv)?:\/\/[^/?]+)\/?(\?.*)?$/.exec(MONGODB_URI.trim());
  if (!unnamed || NODE_ENV === 'production' || RENDER) return MONGODB_URI;
  return `${unnamed[1]}/krikbuzz-dev${unnamed[2] ?? ''}`;
}

export function getConfig() {
  const config = {
    port: Number(process.env.PORT) || 4000,
    mongodbUri: databaseUri(process.env),
    jwtSecret: process.env.JWT_SECRET,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    adminEmail: process.env.ADMIN_EMAIL,
    adminPassword: process.env.ADMIN_PASSWORD,
    ballIntervalMs: Number(process.env.BALL_INTERVAL_MS) || 2000,
    // Play that never stops: a ball at least this often, videos fast-forwarded to fit. 0 plays them
    // in full instead, with the breaks, toss and pause between matches set below.
    ballGapMs:
      process.env.PACE_BY_CLIPS === 'false' ? 0 : wholeNumber(process.env.BALL_GAP_MS, 2600),
    // Pause after the last ball of each over; 0 turns it off.
    overBreakMs: wholeNumber(process.env.OVER_BREAK_MS, 5000),
    // Predictions for the toss stay open this long; 0 plays without a toss.
    tossMs: wholeNumber(process.env.TOSS_MS, 15_000),
    // From the end of a match to the next one.
    matchBreakMs: wholeNumber(process.env.MATCH_BREAK_MS, 5000),
    // Wait for each ball's animations before the next ball. Off: balls come at BALL_INTERVAL_MS.
    paceByClips: process.env.PACE_BY_CLIPS !== 'false',
    simSeed: process.env.SIM_SEED || 'demo',
    simAutostart: process.env.SIM_AUTOSTART !== 'false',
    groqApiKey: process.env.GROQ_API_KEY || undefined,
    groqModel: process.env.GROQ_MODEL?.trim() || undefined,
    geminiApiKey: process.env.GEMINI_API_KEY || undefined,
    geminiModel: process.env.GEMINI_MODEL?.trim() || undefined,
    llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS) || 2000,
    askTimeoutMs: Number(process.env.ASK_TIMEOUT_MS) || 5000,
    summaryTimeoutMs: Number(process.env.SUMMARY_TIMEOUT_MS) || 8000,
    llmModerationTimeoutMs: Number(process.env.LLM_MODERATION_TIMEOUT_MS) || 1500,
    production: isProduction(),
    development: (process.env.NODE_ENV ?? '').trim() === 'development',
    corsOrigins: corsOrigins(),
    // Password reset emails: SMTP login and sender.
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: Number(process.env.SMTP_PORT) || 587,
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
      from: process.env.MAIL_FROM || '',
      brevoApiKey: process.env.BREVO_API_KEY?.trim() || '',
    },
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
