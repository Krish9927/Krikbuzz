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
    // On a wicket: bowled, caught, lbw, runout or stumped (balls stored before this have none).
    dismissal: { type: String, default: null },
    scoreAfter: { runs: Number, wickets: Number, overs: String },
    // The next match has other sides, so the ball itself says who played (used by the archive).
    battingTeam: { type: String, default: null },
    bowlingTeam: { type: String, default: null },
    batter: { type: String, default: null }, // on strike for this delivery
    bowler: { type: String, default: null },
    // Alert-worthy moments, most important first: wicket, hattrick, hundred, fifty, six, four.
    events: { type: [String], default: [] },
    // The striker's runs and balls after this delivery (matches with squads only).
    batterScore: {
      type: new mongoose.Schema({ runs: Number, balls: Number }, { _id: false }),
      default: null,
    },
    // Filled in asynchronously by the commentary queue, after the ball is published.
    commentary: {
      type: new mongoose.Schema({ text: String, source: String }, { _id: false }),
      default: null,
    },
    // Set when the ball's cycle is archived. A TTL index on it (managed by db.js) is the backstop
    // that removes old cycles even if the cleanup job never runs. Unset while the cycle is live.
    finishedAt: { type: Date, default: undefined },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Makes seq unique per match AND serves GET /balls?since= (filter on matchId + seq, sort by seq).
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
// Locks predictions (has this over had a ball?) and lets retention delete one cycle in batches.
ballSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1 });

export const Ball = mongoose.models.Ball || mongoose.model('Ball', ballSchema);
