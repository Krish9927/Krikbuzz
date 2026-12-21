import mongoose from 'mongoose';
import { User } from './models/User.js';
import { Match } from './models/Match.js';
import { Ball } from './models/Ball.js';

export async function connectDb(uri) {
  await mongoose.connect(uri);
  // Build unique indexes (user email, ball matchId+seq) before any request.
  await Promise.all([User.init(), Match.init(), Ball.init()]);
}

export async function disconnectDb() {
  await mongoose.disconnect();
}
