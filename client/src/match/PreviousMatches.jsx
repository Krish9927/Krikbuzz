import { formatUpdated } from '../offline/scorecardCache.js';

const SHOWN = 5;

const scoreLine = (i) => `${i.battingTeam} ${i.runs}/${i.wickets} (${i.overs} ov)`;

/**
 * Finished cycles of this match, from their archives (the balls of old cycles are deleted by
 * data retention, but each keeps a small archive). Renders nothing until there is one.
 */
export function PreviousMatches({ archives }) {
  if (!archives?.length) return null;
  return (
    <section className="previous card" aria-labelledby="previous-title">
      <h2 id="previous-title">Previous matches</h2>
      <ol className="previous-list">
        {archives.slice(0, SHOWN).map((a) => (
          <li key={a.cycle} className="previous-item">
            <p className="previous-result">
              {a.result ?? (a.status === 'abandoned' ? 'Restarted before the end' : 'Finished')}
            </p>
            {a.innings.length > 0 && <p>{a.innings.map(scoreLine).join(' · ')}</p>}
            <p className="muted">
              {[
                a.topScorer &&
                  `Top scorer ${a.topScorer.name} ${a.topScorer.runs} (${a.topScorer.balls})`,
                a.topWicketTaker &&
                  `best bowling ${a.topWicketTaker.name} ${a.topWicketTaker.wickets}/${a.topWicketTaker.runsConceded}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p className="muted previous-meta">
              Match {a.cycle} · ended{' '}
              <time dateTime={new Date(a.endedAt).toISOString()}>{formatUpdated(a.endedAt)}</time>
              {a.leaderboard?.[0] &&
                ` · predictions winner ${a.leaderboard[0].name} (${a.leaderboard[0].points} pts)`}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
