import mongoose from 'mongoose';

const inningsSchema = new mongoose.Schema(
  {
    battingTeam: { type: String, required: true },
    bowlingTeam: { type: String, required: true },
    state: { type: mongoose.Schema.Types.Mixed, required: true }, // see lib/scoring.js
    // Squad indexes of striker, non-striker and next batter (see lib/players.js). Null when the
    // match has no squads.
    lineup: { type: mongoose.Schema.Types.Mixed, default: null },
    // Batting and bowling figures: { batters: { [name]: {...} }, bowlers: { [name]: {...} } }.
    stats: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false },
);

const matchSchema = new mongoose.Schema(
  {
    _id: { type: String }, // readable ids such as "demo"
    title: { type: String, required: true },
    teams: { type: [String], required: true }, // [batting first, batting second]
    // Shirt colours of the current cycle: { [team]: 'red' | 'yellow' }.
    kits: { type: mongoose.Schema.Types.Mixed, default: null },
    // { status: 'open' | 'done', closesAt, winner, decision: 'bat' | 'field' }, or null when the
    // match is played without a toss (lib/toss.js).
    toss: { type: mongoose.Schema.Types.Mixed, default: null },
    // The match after this one, drawn early so fans can call its toss while this one goes on:
    // { title, teams, kits, squads, profiles } (lib/toss.js).
    next: { type: mongoose.Schema.Types.Mixed, default: null },
    // Optional: { [team]: [11 player names in batting order] }. Enables batter/bowler on balls.
    squads: { type: mongoose.Schema.Types.Mixed, default: null },
    // Optional: { [team]: { captain, viceCaptain, players: { [name]: skills } } } (sim/profiles.js).
    profiles: { type: mongoose.Schema.Types.Mixed, default: null },
    // Weather and pitch of the current cycle (sim/conditions.js).
    conditions: { type: mongoose.Schema.Types.Mixed, default: null },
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
