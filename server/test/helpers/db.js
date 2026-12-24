import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { inject } from 'vitest';
import { connectDb, disconnectDb } from '../../src/db.js';

process.env.JWT_SECRET ??= 'test-secret';

/** Connects to the shared test MongoDB, using a fresh database for this test file. */
export async function startDb() {
  const uri = new URL(inject('mongoUri'));
  uri.pathname = `/test-${randomUUID()}`;
  await connectDb(uri.toString());
}

export async function clearDb() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

export async function stopDb() {
  await mongoose.connection.db?.dropDatabase();
  await disconnectDb();
}
