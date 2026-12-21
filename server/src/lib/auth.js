import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { getConfig } from '../config.js';

export function hashPassword(password) {
  return bcrypt.hash(password, getConfig().bcryptRounds);
}

export function checkPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

/** The token only identifies the user; the role is always read from the database. */
export function signToken(user) {
  const { jwtSecret, jwtExpiresIn } = getConfig();
  return jwt.sign({ sub: user._id.toString() }, jwtSecret, { expiresIn: jwtExpiresIn });
}

/** Returns the user id, or null when the token is missing, invalid or expired. */
export function verifyToken(token) {
  try {
    return jwt.verify(token, getConfig().jwtSecret).sub ?? null;
  } catch {
    return null;
  }
}
