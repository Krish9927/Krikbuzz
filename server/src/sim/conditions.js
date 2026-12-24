import { createRng, seedFrom } from './rng.js';

// Weather and pitch for one cycle of a match. Rolled from the match id and cycle, so the same
// cycle always gets the same conditions (and tests can predict them).

export const WEATHER = {
  sunny: { label: 'Sunny', note: 'Good batting light, the ball comes onto the bat.' },
  overcast: { label: 'Overcast', note: 'Cloud cover helps fast and medium bowlers swing it.' },
  humid: { label: 'Humid', note: 'Heavy air: medium pacers get extra movement.' },
  dew: { label: 'Evening dew', note: 'A wet ball in the chase: hard to grip for spinners.' },
};

export const PITCHES = {
  flat: { label: 'Flat', note: 'True bounce, a batting paradise.' },
  green: { label: 'Green', note: 'Grass on the surface: seam movement for the quicks.' },
  dry: { label: 'Dry and turning', note: 'Cracks open up and spinners get grip.' },
  balanced: { label: 'Balanced', note: 'Something for everyone.' },
};

/** One match in four is stopped by rain (when: lib/clips.js). */
export const isRainMatch = (cycle) => cycle % 4 === 0;

/** Conditions for cycle `cycle` of match `matchId`. */
export function rollConditions(matchId, cycle = 1) {
  const rng = createRng(seedFrom(`${matchId}:conditions:${cycle}`));
  const pick = (keys) => keys[Math.floor(rng.next() * keys.length)];
  const rolled = pick(Object.keys(WEATHER));
  const weather = isRainMatch(cycle) ? 'overcast' : rolled; // it cannot rain from a sunny sky
  const pitch = pick(Object.keys(PITCHES));
  return { weather, pitch };
}

/** Which bowling type (or the batters) the conditions favour, for the Conditions tab. */
export function favours({ weather, pitch } = {}) {
  const out = [];
  if (pitch === 'flat') out.push('batters');
  if (pitch === 'green' || weather === 'overcast') out.push('fast');
  if (weather === 'humid' || weather === 'overcast') out.push('medium');
  if (pitch === 'dry') out.push('spin');
  if (weather === 'sunny' && !out.includes('batters')) out.push('batters');
  if (weather === 'dew') out.push('chasing side');
  return out.length ? [...new Set(out)] : ['nobody in particular'];
}

/** The conditions with labels and notes, as the API returns them. */
export function describeConditions(conditions) {
  if (!conditions) return null;
  const { weather, pitch } = conditions;
  return {
    weather,
    pitch,
    weatherLabel: WEATHER[weather]?.label ?? weather,
    weatherNote: WEATHER[weather]?.note ?? '',
    pitchLabel: PITCHES[pitch]?.label ?? pitch,
    pitchNote: PITCHES[pitch]?.note ?? '',
    favours: favours(conditions),
  };
}
