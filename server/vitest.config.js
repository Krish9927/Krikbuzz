import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/globalSetup.js'],
    // The first run downloads a MongoDB binary for mongodb-memory-server.
    hookTimeout: 120_000,
    // Database-heavy tests can be slow on a busy disk; fail on real hangs, not slowness.
    testTimeout: 15_000,
  },
});
