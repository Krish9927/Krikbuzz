import mongoose from 'mongoose';
import { BUCKETS } from '../lib/scoring.js';
import { MARKETS } from '../lib/markets.js';

// One optional pick per market (lib/markets.js), e.g. { wicket: 'yes', sixes: '1' }.
const picksSchema = new mongoose.Schema(
  Object.fromEntries(
    Object.entries(MARKETS).map(([k, m]) => [k, { type: String, enum: m.options, default: null }]),
  ),
  { _id: false },
);

const predictionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true }, // the demo match loops, so overs repeat per cycle
    innings: { type: Number, required: true }, // 1 or 2; 0 is the toss
    over: { type: Number, required: true }, // 0-based, same as ball.over
    // The runs range. Optional since fans can also (or only) pick the other markets.
    bucket: { type: String, enum: BUCKETS, default: null },
    picks: { type: picksSchema, default: () => ({}) },
    toss: { type: String, default: null }, // the team picked to win the toss (innings 0 only)
    // Filled in once the over is complete:
    overRuns: { type: Number, default: null },
    actualBucket: { type: String, default: null },
    points: { type: Number, default: null }, // total of the runs pick and every market
    // What the over did per market, the points per pick, and how many picks were right.
    results: { type: mongoose.Schema.Types.Mixed, default: null },
    breakdown: { type: mongoose.Schema.Types.Mixed, default: null },
    correct: { type: Number, default: null },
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
