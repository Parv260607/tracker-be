import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 60000,
    hookTimeout: 180000, // first run downloads a mongod binary
    fileParallelism: false,
    env: { NODE_ENV: 'test', JWT_SECRET: 'test-secret' },
  },
});
