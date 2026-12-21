// Realistic match summaries and balls (the shapes the server sends) for match centre tests.

export function summary(extra = {}) {
  return {
    id: 'demo',
    title: 'Harbour Hawks vs Desert Falcons',
    teams: ['Harbour Hawks', 'Desert Falcons'],
    maxOvers: 2,
    status: 'live',
    cycle: 1,
    currentInnings: 0,
    innings: [
      {
        battingTeam: 'Harbour Hawks',
        bowlingTeam: 'Desert Falcons',
        state: { runs: 0, wickets: 0, legalBalls: 0, target: null },
      },
      {
        battingTeam: 'Desert Falcons',
        bowlingTeam: 'Harbour Hawks',
        state: { runs: 0, wickets: 0, legalBalls: 0, target: null },
      },
    ],
    result: null,
    lastSeq: 0,
    ...extra,
  };
}

/**
 * A delivery of innings 1, cycle 1. `over`/`ball` place it; `runs`, `wicket`, `extra` describe it;
 * `after` is the scoreAfter it carries.
 */
export function delivery(seq, { over = 0, ball = seq, after, ...rest } = {}) {
  return {
    seq,
    cycle: 1,
    innings: 1,
    over,
    ballInOver: ball,
    label: `${over}.${ball}`,
    isLegal: !rest.extra || rest.extra === 'bye' || rest.extra === 'legbye',
    extra: null,
    runs: 1,
    wicket: false,
    batter: 'A. Striker',
    bowler: 'B. Bowler',
    commentary: null,
    scoreAfter: after ?? { runs: seq, wickets: 0, overs: `${over}.${ball}` },
    ...rest,
  };
}
