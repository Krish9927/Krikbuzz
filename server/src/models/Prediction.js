import mongoose from 'mongoose';
import { BUCKETS } from '../lib/scoring.js';

const predictionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true }, // the demo match loops, so overs repeat per cycle
    innings: { type: Number, required: true }, // 1 or 2
    over: { type: Number, required: true }, // 0-based, same as ball.over
    bucket: { type: String, enum: BUCKETS, required: true },
    // Filled in once the over is complete:
    overRuns: { type: Number, default: null },
    actualBucket: { type: String, default: null },
    points: { type: Number, default: null },
    scoredAt: { type: Date, default: null },
    // Set when the cycle is archived; a TTL index on it (managed by db.js) is the backstop.
    finishedAt: { type: Date, default: undefined },
  },
  { timestamps: true },
);

// One prediction per user per over. Also serves the "predictions of this over" lookup.
predictionSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1, userId: 1 }, { unique: true });
// Leaderboard aggregation (one cycle's scored predictions).
predictionSchema.index({ matchId: 1, cycle: 1, scoredAt: 1 });

export const Prediction =
  mongoose.models.Prediction || mongoose.model('Prediction', predictionSchema);
