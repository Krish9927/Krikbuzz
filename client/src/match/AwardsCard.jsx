import { Badge } from '../components/Badge.jsx';

const PLACE = ['1st', '2nd', '3rd'];

/** Top three predictors of the latest finished match, each with a badge and a comment. */
export function AwardsCard({ awards, userId }) {
  if (!awards?.awards?.length) return null;
  return (
    <section className="awards card" aria-labelledby="awards-title">
      <h2 id="awards-title">Top predictors · last match</h2>
      <ol className="award-list">
        {awards.awards.map((a) => (
          <li key={a.rank} className={`award award-${a.badge}`}>
            <span className="award-medal" aria-hidden="true">
              {a.emoji}
            </span>
            <div className="award-body">
              <p className="award-head">
                <span className="visually-hidden">{PLACE[a.rank - 1]}: </span>
                <strong>{a.name}</strong>
                {a.userId === userId && <span className="you"> (you)</span>}{' '}
                <span className="award-title">{a.badgeLabel}</span>
                <span className="award-points">{a.points} pts</span>
              </p>
              <p className="award-comment">{a.comment}</p>
              {a.holds && (
                <p className="award-holds muted">
                  Holds <Badge badge={a.holds} />
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
