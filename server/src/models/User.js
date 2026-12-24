import mongoose from 'mongoose';
import { badgeOf } from '../lib/badges.js';

export const ROLES = ['fan', 'admin'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: '' },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ROLES, default: 'fan' },
    // Forgotten password: hash of the emailed token (lib/passwordReset.js), unset once used.
    resetTokenHash: { type: String, index: { sparse: true } },
    resetExpiresAt: Date,
    // Prediction badges won (top 3 of a finished match): how many of each.
    badges: {
      master: { type: Number, default: 0 },
      pro: { type: Number, default: 0 },
      specialist: { type: Number, default: 0 },
    },
  },
  { timestamps: true },
);

/** The fields that are safe to send to a client. */
userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    role: this.role,
    badges: {
      master: this.badges?.master ?? 0,
      pro: this.badges?.pro ?? 0,
      specialist: this.badges?.specialist ?? 0,
    },
    badge: badgeOf(this.badges),
  };
};

export const User = mongoose.models.User || mongoose.model('User', userSchema);
