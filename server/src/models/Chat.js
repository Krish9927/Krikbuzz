import mongoose from 'mongoose';

const chatSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    // The match cycle it was posted in, so retention can delete old cycles' chat. Messages from
    // before this field existed have none; the createdAt TTL index removes those.
    cycle: { type: Number, default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true }, // display name at the time of posting
    // The poster's prediction badge at the time of posting (lib/badges.js), if any.
    badge: { type: mongoose.Schema.Types.Mixed, default: null },
    text: { type: String, required: true },
    moderatedBy: { type: String, enum: ['llm', 'local-fallback'], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// History: the latest messages of a match.
chatSchema.index({ matchId: 1, createdAt: -1 });
// Retention: delete one old cycle's messages in batches.
chatSchema.index({ matchId: 1, cycle: 1 });
// (The TTL index on createdAt is managed by db.js, because its lifetime comes from CHAT_TTL_HOURS.)

export const Chat = mongoose.models.Chat || mongoose.model('Chat', chatSchema, 'chats');
