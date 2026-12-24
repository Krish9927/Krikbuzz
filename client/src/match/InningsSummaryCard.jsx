/** End-of-innings card: the innings total and its three highlights. */
export function InningsSummaryCard({ summary }) {
  const titleId = `summary-${summary.cycle}-${summary.innings}`;
  return (
    <section className="card innings-summary" aria-labelledby={titleId}>
      <h2 id={titleId}>
        Innings {summary.innings} summary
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

/** Every summary of the current cycle, latest innings first. */
export function InningsSummaries({ summaries }) {
  if (!summaries?.length) return null;
  return (
    <div className="innings-summaries">
      {[...summaries].reverse().map((s) => (
        <InningsSummaryCard key={`${s.cycle}-${s.innings}`} summary={s} />
      ))}
    </div>
  );
}
