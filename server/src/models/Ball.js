import mongoose from 'mongoose';

const ballSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    seq: { type: Number, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, required: true }, // 1 or 2
    over: Number,
    ballInOver: Number,
    label: String,
    isLegal: Boolean,
    extra: { type: String, default: null },
    runs: Number,
    batterRuns: Number,
    extrasRuns: Number,
    wicket: Boolean,
    scoreAfter: { runs: Number, wickets: Number, overs: String },
    batter: { type: String, default: null }, // on strike for this delivery
    bowler: { type: String, default: null },
    // Filled in asynchronously by the commentary queue, after the ball is published.
    commentary: {
      type: new mongoose.Schema({ text: String, source: String }, { _id: false }),
      default: null,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Makes seq unique per match AND serves GET /balls?since= (filter on matchId + seq, sort by seq).
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

export const Ball = mongoose.models.Ball || mongoose.model('Ball', ballSchema);
