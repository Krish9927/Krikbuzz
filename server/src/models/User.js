import mongoose from 'mongoose';

export const ROLES = ['fan', 'admin'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: '' },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ROLES, default: 'fan' },
  },
  { timestamps: true },
);

/** The fields that are safe to send to a client. */
userSchema.methods.toPublic = function toPublic() {
  return { id: this._id.toString(), name: this.name, email: this.email, role: this.role };
};

export const User = mongoose.models.User || mongoose.model('User', userSchema);
