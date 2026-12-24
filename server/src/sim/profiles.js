// Player skills, and the invented sides a match starts with before the first draw (the sides the app
// draws are in franchises.js). Stars are fixed; form
// (lib/form.js) moves with the match. A match without profiles plays with neutral odds.
//
// bat, bowl, intent: 1-5 stars (bowl 0 = does not bowl). intent is how hard the batter looks to
// hit (the "priority of hitting"): more boundaries, more risk.
// bowlType: 'fast' | 'medium' | 'spin' | null. death: a death-overs specialist.

export const ROLES = ['Batter', 'Wicketkeeper', 'All-rounder', 'Bowler'];
export const BOWL_TYPES = ['fast', 'medium', 'spin'];

/** One player's skills, plus career figures when known. */
export const player = (role, bat, bowl, intent, bowlType = null, death = false, career = null) => ({
  role,
  bat,
  bowl,
  intent,
  bowlType,
  death,
  ...(career && { career }),
});
const p = player;

export const DEMO_PROFILES = {
  'Harbour Hawks': {
    captain: 'Tejas Rook',
    viceCaptain: 'Varun Keel',
    players: {
      'Arin Vale': p('Batter', 4, 0, 5),
      'Kabir Moss': p('Wicketkeeper', 4, 0, 3),
      'Tejas Rook': p('Batter', 5, 0, 3),
      'Ishan Pike': p('Batter', 4, 1, 4, 'medium'),
      'Rohan Delt': p('All-rounder', 3, 2, 5, 'medium'),
      'Milan Shore': p('All-rounder', 3, 2, 4, 'spin'),
      'Varun Keel': p('All-rounder', 3, 4, 3, 'spin'),
      'Neel Brask': p('Bowler', 2, 4, 2, 'fast'),
      'Omkar Tide': p('Bowler', 2, 3, 2, 'medium'),
      'Sahil Fenn': p('Bowler', 1, 5, 1, 'fast', true),
      'Yash Corrow': p('Bowler', 1, 4, 2, 'spin'),
    },
  },
  'Desert Falcons': {
    captain: 'Dev Marlow',
    viceCaptain: 'Kunal Drift',
    players: {
      'Dev Marlow': p('Batter', 5, 0, 4),
      'Aakash Dune': p('Batter', 4, 0, 5),
      'Pranav Sable': p('Wicketkeeper', 4, 0, 3),
      'Ritvik Haze': p('Batter', 3, 1, 4, 'spin'),
      'Zubin Crest': p('All-rounder', 4, 2, 5, 'medium'),
      'Harsh Ember': p('All-rounder', 3, 2, 4, 'medium'),
      'Kunal Drift': p('All-rounder', 3, 4, 3, 'fast', true),
      'Siddh Mirage': p('Bowler', 2, 4, 2, 'spin'),
      'Tarun Flint': p('Bowler', 2, 3, 2, 'medium'),
      'Anay Quill': p('Bowler', 1, 4, 1, 'spin'),
      'Lakshay Torr': p('Bowler', 1, 5, 2, 'fast', true),
    },
  },
};

/** The profile of one player, or a neutral one when the match or player has none. */
export const NEUTRAL = p('Batter', 3, 3, 3, null);

export function profileOf(match, team, name) {
  return match?.profiles?.[team]?.players?.[name] ?? NEUTRAL;
}

export const hasProfiles = (match) => Boolean(match?.profiles && match?.squads);
