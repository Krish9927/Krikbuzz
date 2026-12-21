import mongoose from 'mongoose';
import { User } from './models/User.js';
import { Match } from './models/Match.js';
import { Ball } from './models/Ball.js';
import { Prediction } from './models/Prediction.js';
import { Chat } from './models/Chat.js';
import { Summary } from './models/Summary.js';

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
  ]);
}

export async function disconnectDb() {
  await mongoose.disconnect();
}
