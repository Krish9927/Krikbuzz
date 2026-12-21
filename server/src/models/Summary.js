import mongoose from 'mongoose';

/** Three highlights for one finished innings, written by the LLM or the template. */
const summarySchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, required: true }, // 1 or 2
    battingTeam: String,
    runs: Number,
    wickets: Number,
    overs: String,
    highlights: { type: [String], required: true },
    source: { type: String, enum: ['llm', 'template'], required: true },
    facts: { type: mongoose.Schema.Types.Mixed }, // what the highlights were written from
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// One summary per innings: makes creating it idempotent across retries and instances.
summarySchema.index({ matchId: 1, cycle: 1, innings: 1 }, { unique: true });

export const Summary =
  mongoose.models.Summary || mongoose.model('Summary', summarySchema, 'summaries');
