import { describe, it, expect } from 'vitest';
import { MARKETS, marketPoints } from './markets.js';
import { MARKETS as SERVER } from '../../../server/src/lib/markets.js';

describe('prediction markets', () => {
  it('match the server: same markets, options and points', () => {
    expect(MARKETS.map((m) => m.key)).toEqual(Object.keys(SERVER));
    for (const m of MARKETS) {
      expect(m.options).toEqual(SERVER[m.key].options);
      expect(m.points).toEqual(SERVER[m.key].points);
      expect(m.question).toBe(SERVER[m.key].question);
    }
  });

  it('scores my picks against an over', () => {
    expect(marketPoints({ wicket: 'yes', sixes: '0' }, { wicket: 'yes', sixes: '1' })).toEqual({
      wicket: 5,
      sixes: 0,
    });
    expect(marketPoints({}, { wicket: 'no' })).toEqual({});
  });
});
