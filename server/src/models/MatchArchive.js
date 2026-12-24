import mongoose from 'mongoose';

/**
 * One small document per finished match cycle, written before the cycle's balls, predictions,
 * chat and summaries are deleted by the retention cleanup (see jobs/cleanup.js).
 */
const matchArchiveSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    title: String,
    teams: [String],
    // completed: the match was played to a result. abandoned: the cycle was reset before the end.
    status: { type: String, enum: ['completed', 'abandoned'], required: true },
    result: { type: String, default: null },
    endedAt: { type: Date, required: true }, // the grace period before deletion counts from here
    innings: [
      {
        _id: false,
        innings: Number,
        battingTeam: String,
        runs: Number,
        wickets: Number,
        overs: String,
      },
    ],
    topScorer: { type: mongoose.Schema.Types.Mixed, default: null }, // { name, runs, balls }
    topWicketTaker: { type: mongoose.Schema.Types.Mixed, default: null }, // { name, wickets, runsConceded }
    summaries: [
      { _id: false, innings: Number, battingTeam: String, highlights: [String], source: String },
    ],
    leaderboard: [
      {
        _id: false,
        rank: Number,
        userId: String,
        name: String,
        points: Number,
        exact: Number,
        predictions: Number,
      },
    ],
    // What the cycle held when it was archived, i.e. what the cleanup will remove later.
    counts: { balls: Number, predictions: Number, chats: Number, summaries: Number },
    // Filled in by the cleanup once the cycle's data is gone.
    purgedAt: { type: Date, default: null },
    removed: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// One archive per cycle (writes are idempotent), and the newest-first list per match.
matchArchiveSchema.index({ matchId: 1, cycle: 1 }, { unique: true });
matchArchiveSchema.index({ matchId: 1, endedAt: -1 });

export const MatchArchive =
  mongoose.models.MatchArchive ||
  mongoose.model('MatchArchive', matchArchiveSchema, 'matchArchives');
