import mongoose from 'mongoose';
import { User } from './models/User.js';

export async function connectDb(uri) {
  await mongoose.connect(uri);
  await User.init(); // builds the unique email index before any request
}

export async function disconnectDb() {
  await mongoose.disconnect();
}
