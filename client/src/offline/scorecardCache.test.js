import { describe, it, expect } from 'vitest';
import { CACHED_BALLS, formatUpdated, loadScorecard, saveScorecard } from './scorecardCache.js';
import { delivery, summary } from '../test/cricket.js';

describe('scorecard cache', () => {
  it('saves and loads the latest scorecard with its time', () => {
    const balls = [delivery(1), delivery(2)];
    expect(saveScorecard('demo', { match: summary(), balls }, { now: 1000 })).toBe(true);
    expect(loadScorecard('demo')).toEqual({ match: summary(), balls, savedAt: 1000 });
    expect(loadScorecard('other')).toBeNull();
  });

  it('keeps only the most recent balls', () => {
    const balls = Array.from({ length: CACHED_BALLS + 10 }, (_, i) => delivery(i + 1));
    saveScorecard('demo', { match: summary(), balls });
    const saved = loadScorecard('demo').balls;
    expect(saved).toHaveLength(CACHED_BALLS);
    expect(saved.at(-1).seq).toBe(CACHED_BALLS + 10);
  });

  it('saves nothing without a match', () => {
    expect(saveScorecard('demo', { match: null, balls: [] })).toBe(false);
    expect(loadScorecard('demo')).toBeNull();
  });

  it('ignores corrupt data and storage errors', () => {
    localStorage.setItem('krikbuzz:scorecard:demo', '{not json');
    expect(loadScorecard('demo')).toBeNull();
    localStorage.setItem('krikbuzz:scorecard:demo', JSON.stringify({ match: {}, balls: 'x' }));
    expect(loadScorecard('demo')).toBeNull();
    const full = {
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    expect(saveScorecard('demo', { match: summary(), balls: [] }, { storage: full })).toBe(false);
  });

  it('formats the time, adding the date when it is not today', () => {
    const at = new Date(2026, 11, 21, 14, 32).getTime();
    expect(formatUpdated(at, { now: at + 60_000, locale: 'en-GB' })).toBe('14:32');
    expect(formatUpdated(at, { now: at + 2 * 86_400_000, locale: 'en-GB' })).toBe('21 Dec, 14:32');
  });
});
