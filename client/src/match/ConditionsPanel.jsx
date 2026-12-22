import { EmptyState, ErrorState, SkeletonList } from '../components/States.jsx';

const PHASE = { powerplay: 'Powerplay', middle: 'Middle overs', death: 'Death overs' };
const BOWL_TYPE = { fast: 'fast', medium: 'medium pace', spin: 'spin' };
const SETTLED = { new: 'just in', settling: 'getting settled', set: 'set' };
const FAVOURS = {
  batters: 'Batters',
  fast: 'Fast bowlers',
  medium: 'Medium pacers',
  spin: 'Spinners',
  'chasing side': 'The chasing side',
  'nobody in particular': 'Nobody in particular',
};

/** Weather, pitch, phase and why the next ball leans to the batter or the bowler. */
export function ConditionsPanel({ squad }) {
  const { data, error, retry } = squad;
  if (error && !data)
    return <ErrorState message={`Couldn't load the conditions. ${error}`} onRetry={retry} />;
  if (!data) return <SkeletonList count={3} label="Loading conditions" />;
  const c = data.conditions;
  const m = data.matchup;
  return (
    <section aria-labelledby="conditions-title" className="conditions">
      <h2 id="conditions-title" className="visually-hidden">
        Match conditions
      </h2>
      {!c ? (
        <EmptyState title="No conditions for this match">
          <p className="muted">Weather and pitch are rolled for matches with player ratings.</p>
        </EmptyState>
      ) : (
        <div className="conditions-grid">
          <div className="card condition">
            <p className="condition-kind muted">Weather</p>
            <p className="condition-value">{c.weatherLabel}</p>
            <p className="muted">{c.weatherNote}</p>
          </div>
          <div className="card condition">
            <p className="condition-kind muted">Pitch</p>
            <p className="condition-value">{c.pitchLabel}</p>
            <p className="muted">{c.pitchNote}</p>
          </div>
          <p className="condition-favours">
            Favours: <strong>{c.favours.map((f) => FAVOURS[f] ?? f).join(', ')}</strong>
          </p>
        </div>
      )}

      {m ? (
        <div className="card matchup" aria-live="polite">
          <h3>
            Over {m.over} · {PHASE[m.phase]}
          </h3>
          {m.batter && m.bowler && (
            <p>
              <strong>{m.batter.name}</strong> ({SETTLED[m.batter.settled]}) facing{' '}
              <strong>{m.bowler.name}</strong>
              {m.bowler.bowlType && ` (${BOWL_TYPE[m.bowler.bowlType]})`}
            </p>
          )}
          <dl className="chances">
            <div>
              <dt>Boundary</dt>
              <dd>{m.chances.boundary}%</dd>
            </div>
            <div>
              <dt>Wicket</dt>
              <dd>{m.chances.wicket}%</dd>
            </div>
            <div>
              <dt>Dot ball</dt>
              <dd>{m.chances.dot}%</dd>
            </div>
          </dl>
          <p className="muted">Chances for the next ball, from:</p>
          <ul className="factors">
            {m.factors.map((f) => (
              <li key={f.label} className={`factor factor-${f.side}`}>
                <span className="factor-side">{f.side === 'bat' ? 'Bat' : 'Ball'}</span>
                {f.label}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="muted">The matchup shows here while the match is live.</p>
      )}
    </section>
  );
}
