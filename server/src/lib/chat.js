import { Chat } from '../models/Chat.js';
import { User } from '../models/User.js';
import { Match } from '../models/Match.js';
import { createRateLimiter } from './rateLimit.js';
import { moderate } from './moderation.js';
import { displayName } from './users.js';
import { badgeOf } from './badges.js';
import { getHub } from '../realtime/hub.js';

export const MAX_CHAT_CHARS = 280;
export const CHAT_HISTORY_DEFAULT = 50;
export const CHAT_HISTORY_MAX = 100;

/** 5 messages per 10 s per user per match. */
export const chatLimiter = createRateLimiter({ limit: 5, windowMs: 10_000, name: 'chat' });

export class ChatError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

export function chatJson(c) {
  return {
    id: c._id.toString(),
    matchId: c.matchId,
    userId: c.userId.toString(),
    name: c.name,
    badge: c.badge ?? null,
    text: c.text,
    createdAt: c.createdAt,
  };
}

/**
 * Rate limit -> moderation -> store -> publish. Blocked messages are never stored or published.
 * Every attempt counts towards the rate limit, blocked ones included, so the filter cannot be
 * probed at full speed.
 */
export async function postChat({ matchId, userId, text, llmTimeoutMs }) {
  const limit = await chatLimiter.hit(`${userId}:${matchId}`);
  if (!limit.allowed) {
    throw new ChatError(429, 'RATE_LIMITED', 'Too many messages, slow down', {
      retryAfterSec: limit.retryAfterSec,
    });
  }

  const verdict = await moderate(text, { timeoutMs: llmTimeoutMs });
  if (!verdict.allowed) {
    throw new ChatError(422, 'MESSAGE_BLOCKED', 'Message was blocked by moderation', {
      details: [{ reason: verdict.reason }],
    });
  }

  const [user, match] = await Promise.all([
    User.findById(userId).select('name badges').lean(),
    Match.findById(matchId).select('cycle').lean(),
  ]);
  if (!user) throw new ChatError(401, 'UNAUTHORIZED', 'User no longer exists');

  const doc = await Chat.create({
    matchId,
    cycle: match?.cycle ?? null,
    userId,
    name: displayName(user),
    badge: badgeOf(user?.badges),
    text,
    moderatedBy: verdict.moderatedBy,
  });
  const message = chatJson(doc);
  getHub().publish(matchId, JSON.stringify({ type: 'chat', message, serverTs: Date.now() }));
  return message;
}

/** "?limit=" as 1..100, default 50. */
export function parseLimit(raw) {
  if (typeof raw !== 'string' || !/^\d{1,4}$/.test(raw) || Number(raw) < 1) {
    return CHAT_HISTORY_DEFAULT;
  }
  return Math.min(Number(raw), CHAT_HISTORY_MAX);
}

/** The latest `limit` messages, oldest first. */
export async function chatHistory(matchId, limit) {
  const latest = await Chat.find({ matchId }).sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
  return latest.reverse().map(chatJson);
}
