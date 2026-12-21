import mongoose from 'mongoose';

const chatSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true }, // display name at the time of posting
    text: { type: String, required: true },
    moderatedBy: { type: String, enum: ['llm', 'local-fallback'], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// History: the latest messages of a match.
chatSchema.index({ matchId: 1, createdAt: -1 });

export const Chat = mongoose.models.Chat || mongoose.model('Chat', chatSchema, 'chats');
