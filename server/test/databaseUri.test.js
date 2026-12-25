import { expect, it } from 'vitest';
import { databaseUri } from '../src/config.js';

const MONGODB_URI = 'mongodb+srv://u:p%40x@cluster0.example.net';

it('gives a development server its own database, and leaves every other URI alone', () => {
  expect(databaseUri({ MONGODB_URI })).toBe(`${MONGODB_URI}/krikbuzz-dev`);
  expect(databaseUri({ MONGODB_URI: `${MONGODB_URI}/?w=majority` })).toBe(
    `${MONGODB_URI}/krikbuzz-dev?w=majority`,
  );
  expect(databaseUri({ MONGODB_URI, RENDER: 'true' })).toBe(MONGODB_URI);
  expect(databaseUri({ MONGODB_URI, NODE_ENV: 'production' })).toBe(MONGODB_URI);
  const named = `${MONGODB_URI}/krikbuzz?w=majority`;
  expect(databaseUri({ MONGODB_URI: named })).toBe(named);
});
