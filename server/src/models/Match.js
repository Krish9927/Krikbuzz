import mongoose from 'mongoose';

const inningsSchema = new mongoose.Schema(
  {
    battingTeam: { type: String, required: true },
    bowlingTeam: { type: String, required: true },
    state: { type: mongoose.Schema.Types.Mixed, required: true }, // see lib/scoring.js
  },
  { _id: false },
);

const matchSchema = new mongoose.Schema(
  {
    _id: { type: String }, // readable ids such as "demo"
    title: { type: String, required: true },
    teams: { type: [String], required: true }, // [batting first, batting second]
    maxOvers: { type: Number, default: 20 },
    status: { type: String, enum: ['live', 'completed'], default: 'live' },
    cycle: { type: Number, default: 1 }, // bumped each time the match restarts
    currentInnings: { type: Number, default: 0 }, // index into innings
    innings: { type: [inningsSchema], default: [] },
    result: { type: String, default: null },
    completedAt: { type: Date, default: null },
    lastSeq: { type: Number, default: 0 }, // last ball seq; never reset
    simulator: {
      running: { type: Boolean, default: true },
      intervalMs: { type: Number, default: null },
      rngState: { type: Number, default: null },
    },
  },
  { timestamps: true },
);

export const Match = mongoose.models.Match || mongoose.model('Match', matchSchema);
