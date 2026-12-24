import { useState } from 'react';
import { EmptyState, ErrorState, SkeletonList } from '../components/States.jsx';
import { Stars } from './Stars.jsx';

const BOWL_TYPE = { fast: 'Fast', medium: 'Medium pace', spin: 'Spin' };
const SETTLED = { new: 'New', settling: 'Settling', set: 'Set' };

function battingLine(b) {
  if (!b) return null;
  const out = b.out ? '' : '*';
  return `${b.runs}${out} (${b.balls})${b.fours || b.sixes ? ` · ${b.fours}×4 ${b.sixes}×6` : ''}`;
}

function bowlingLine(w) {
  if (!w) return null;
  const overs = `${Math.floor(w.balls / 6)}.${w.balls % 6}`;
  return `${w.wickets}/${w.runs} (${overs} ov)`;
}

/** "T20: 131 matches · 3826 runs, avg 32.4 · 12 wickets, avg 26.1" */
function careerLine({ format, matches, runs, average, wickets, bowlingAverage }) {
  const avg = (v) => (v === null ? '' : `, avg ${v.toFixed(1)}`);
  return [
    `${format}: ${matches} matches`,
    runs !== null && `${runs} runs${avg(average)}`,
    wickets > 0 && `${wickets} wicket${wickets === 1 ? '' : 's'}${avg(bowlingAverage)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function FormBadges({ player }) {
  const badges = [];
  const b = player.batting;
  const w = player.bowling;
  if (b && !b.out && (player.onStrike || player.nonStriker)) {
    badges.push({ text: SETTLED[b.settled], kind: b.settled === 'set' ? 'good' : 'plain' });
  }
  if (b?.hot && !b.out) badges.push({ text: 'Hot form', kind: 'good' });
  if (w?.spell === 'on a roll') badges.push({ text: 'On a roll', kind: 'good' });
  if (w?.spell === 'expensive') badges.push({ text: 'Expensive', kind: 'bad' });
  return badges.map((x) => (
    <span key={x.text} className={`form form-${x.kind}`}>
      {x.text}
    </span>
  ));
}

function PlayerRow({ player }) {
  const live = player.onStrike
    ? 'On strike'
    : player.nonStriker
      ? 'Batting'
      : player.bowlingNow
        ? 'Bowling'
        : null;
  return (
    <li className={`player${live ? ' player-live' : ''}`}>
      <div className="player-head">
        <span className="player-order" aria-hidden="true">
          {player.order}
        </span>
        <span className="player-name">
          {player.name}
          {player.captain && (
            <abbr className="leader" title="Captain">
              C
            </abbr>
          )}
          {player.viceCaptain && (
            <abbr className="leader" title="Vice-captain">
              VC
            </abbr>
          )}
        </span>
        {live && <span className="player-now">{live}</span>}
      </div>
      <p className="player-meta muted">
        {player.role}
        {player.bowlType && player.bowl > 0 && ` · ${BOWL_TYPE[player.bowlType]}`}
        {player.death && ' · Death specialist'}
      </p>
      {player.career && <p className="player-meta muted">Career {careerLine(player.career)}</p>}
      <dl className="player-skills">
        <div>
          <dt>Bat</dt>
          <dd>
            <Stars value={player.bat} label="Batting" />
          </dd>
        </div>
        {player.bowl > 0 && (
          <div>
            <dt>Bowl</dt>
            <dd>
              <Stars value={player.bowl} label="Bowling" />
            </dd>
          </div>
        )}
        <div>
          <dt>Hitting</dt>
          <dd>
            <Stars value={player.intent} label="Hitting intent" />
          </dd>
        </div>
      </dl>
      {(player.batting || player.bowling) && (
        <p className="player-figures">
          {player.batting && <span>{battingLine(player.batting)}</span>}
          {player.bowling && <span>{bowlingLine(player.bowling)}</span>}
          <FormBadges player={player} />
        </p>
      )}
    </li>
  );
}

/** Both squads in batting order, with star ratings, captain/vice-captain and live figures. */
export function SquadPanel({ squad }) {
  const { data, error, retry } = squad;
  const [team, setTeam] = useState(0);
  if (error && !data)
    return <ErrorState message={`Couldn't load the squads. ${error}`} onRetry={retry} />;
  if (!data) return <SkeletonList count={4} label="Loading squads" />;
  if (!data.teams.some((t) => t.players.length)) {
    return (
      <EmptyState title="No squads for this match">
        <p className="muted">Player names appear here when a match has squads.</p>
      </EmptyState>
    );
  }
  const shown = data.teams[team] ?? data.teams[0];
  return (
    <section aria-labelledby="squad-title">
      <h2 id="squad-title" className="visually-hidden">
        Squads
      </h2>
      <div className="segmented" role="group" aria-label="Team">
        {data.teams.map((t, i) => (
          <button
            key={t.team}
            type="button"
            className="segment"
            aria-pressed={i === team}
            onClick={() => setTeam(i)}
          >
            {t.team}
          </button>
        ))}
      </div>
      {!data.hasSkills && <p className="muted">This match has no player ratings.</p>}
      <ol className="players" aria-label={`${shown.team} squad`}>
        {shown.players.map((p) => (
          <PlayerRow key={p.name} player={p} />
        ))}
      </ol>
    </section>
  );
}
