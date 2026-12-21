import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', '');
  const target = env.VITE_API_URL || 'http://localhost:4000';
  return {
    envDir: '..',
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': target,
        '/ws': { target: target.replace(/^http/, 'ws'), ws: true },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.js'],
      // The first test of a file also pays for jsdom and module warm-up; on a busy machine that
      // can pass 5 s. Same limit as the server: fail on real hangs, not slowness.
      testTimeout: 15_000,
    },
  };
});
