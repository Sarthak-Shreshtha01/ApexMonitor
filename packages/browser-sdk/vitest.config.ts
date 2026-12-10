import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Test against the TS SDK's source so the suite doesn't depend on a prior `build:sdks`.
  resolve: {
    alias: {
      '@apexmonitor/sdk': fileURLToPath(new URL('../sdk/src/index.ts', import.meta.url)),
    },
  },
  test: {
    name: 'browser-sdk',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
  },
});
