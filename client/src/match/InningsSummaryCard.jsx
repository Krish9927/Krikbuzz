/** End-of-innings card: the innings total and its three highlights. `past`: of the last match. */
export function InningsSummaryCard({ summary, past = false }) {
  const titleId = `summary-${summary.cycle}-${summary.innings}`;
  return (
    <section className="card innings-summary" aria-labelledby={titleId}>
      <h2 id={titleId}>
        {past && 'Last match: '}Innings {summary.innings} summary
        <span className="innings-summary-score">
          {summary.battingTeam} {summary.runs}/{summary.wickets} ({summary.overs} ov)
        </span>
      </h2>
      <ol className="innings-summary-list">
        {summary.highlights.map((h, i) => (
          // Highlights are a fixed list of three; their text may repeat, their position won't.
          <li key={i}>{h}</li>
        ))}
      </ol>
      <p className="muted innings-summary-source">
        {summary.source === 'llm' ? 'Written by AI from the match stats' : 'From the match stats'}
      </p>
    </section>
  );
}

/** The summaries of match `cycle`, or of the last one until it has its own; latest first. */
export function InningsSummaries({ summaries, cycle }) {
  if (!summaries?.length) return null;
  return (
    <div className="innings-summaries">
      {[...summaries].reverse().map((s) => (
        <InningsSummaryCard key={`${s.cycle}-${s.innings}`} summary={s} past={s.cycle < cycle} />
      ))}
    </div>
  );
}
