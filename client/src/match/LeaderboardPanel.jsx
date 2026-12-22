import { EmptyState, ErrorState, SkeletonList } from '../components/States.jsx';
import { Badge } from '../components/Badge.jsx';

/** Live leaderboard; my row is highlighted. rows: null while loading. */
export function LeaderboardPanel({ rows, error, onRetry, userId }) {
  if (error && !rows)
    return <ErrorState message={`Couldn't load the leaderboard. ${error}`} onRetry={onRetry} />;
  if (!rows) return <SkeletonList count={4} label="Loading leaderboard" />;
  if (rows.length === 0) {
    return (
      <EmptyState title="No scores yet">
        <p className="muted">
          Points appear here when the first predicted over ends. The board starts fresh each match.
        </p>
      </EmptyState>
    );
  }
  return (
    <section aria-labelledby="board-title">
      <h2 id="board-title" className="visually-hidden">
        Leaderboard
      </h2>
      <table className="board">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Name</th>
            <th scope="col" className="num">
              Points
            </th>
            <th scope="col" className="num">
              <abbr title="Correct calls: exact runs ranges and right market picks">Correct</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const mine = r.userId === userId;
            return (
              <tr
                key={r.userId}
                className={mine ? 'board-me' : undefined}
                aria-current={mine || undefined}
              >
                <td>{r.rank}</td>
                <th scope="row">
                  {r.name}
                  {mine && <span className="you"> (you)</span>}
                  {r.badge && (
                    <>
                      {' '}
                      <Badge badge={r.badge} />
                    </>
                  )}
                </th>
                <td className="num">{r.points}</td>
                <td className="num">{r.exact}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
