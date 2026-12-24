import mongoose from 'mongoose';
import { User } from './models/User.js';
import { Match } from './models/Match.js';
import { Ball } from './models/Ball.js';
import { Prediction } from './models/Prediction.js';
import { Chat } from './models/Chat.js';
import { Summary } from './models/Summary.js';
import { MatchArchive } from './models/MatchArchive.js';
import { retentionConfig } from './config.js';

export async function connectDb(uri) {
  await mongoose.connect(uri);
  // Build unique indexes (user email, ball seq, one prediction per over) before any request.
  await Promise.all([
    User.init(),
    Match.init(),
    Ball.init(),
    Prediction.init(),
    Chat.init(),
    Summary.init(),
    MatchArchive.init(),
  ]);
  await ensureTtlIndexes();
}

const HOUR = 3600;

/**
 * The TTL backstops of data retention: MongoDB itself removes chat CHAT_TTL_HOURS after it was
 * posted, and balls and predictions RETENTION_TTL_HOURS after their cycle was archived (the
 * finishedAt field is only set then), even if the cleanup job never runs.
 */
export async function ensureTtlIndexes({ chatTtlHours, archivedTtlHours } = retentionConfig()) {
  await Promise.all([
    ensureTtlIndex(Chat.collection, 'createdAt', chatTtlHours * HOUR),
    ensureTtlIndex(Ball.collection, 'finishedAt', archivedTtlHours * HOUR),
    ensureTtlIndex(Prediction.collection, 'finishedAt', archivedTtlHours * HOUR),
  ]);
}

/**
 * Creates a TTL index on `field`, or changes its lifetime in place (collMod) when the setting
 * changed since it was created. Creating it again with another lifetime would fail.
 */
export async function ensureTtlIndex(collection, field, seconds) {
  const name = `${field}_ttl`;
  const indexes = await collection.indexes().catch((err) => {
    if (err.codeName === 'NamespaceNotFound') return [];
    throw err;
  });
  const existing = indexes.find((i) => i.name === name);
  if (!existing) {
    await collection.createIndex({ [field]: 1 }, { name, expireAfterSeconds: seconds });
  } else if (existing.expireAfterSeconds !== seconds) {
    await mongoose.connection.db.command({
      collMod: collection.collectionName,
      index: { name, expireAfterSeconds: seconds },
    });
  }
}

export async function disconnectDb() {
  await mongoose.disconnect();
}
