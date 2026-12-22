import mongoose from 'mongoose';

/** A top-three finish in one finished match cycle. Kept after the cycle's data is deleted. */
const awardSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    rank: { type: Number, required: true }, // 1, 2 or 3
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true }, // display name when it was won
    badge: { type: String, enum: ['master', 'pro', 'specialist'], required: true },
    specialty: { type: String, default: null }, // the market they scored most in
    points: { type: Number, required: true },
    correct: { type: Number, required: true },
    comment: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// One award per place per cycle: awarding twice (a retry, two instances) changes nothing.
awardSchema.index({ matchId: 1, cycle: 1, rank: 1 }, { unique: true });

export const Award = mongoose.models.Award || mongoose.model('Award', awardSchema);
