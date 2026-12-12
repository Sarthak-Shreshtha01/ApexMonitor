import path from 'node:path';
import { defineConfig } from 'vitest/config';

const r = (p: string) => path.resolve(__dirname, p);

/** Shared path aliases (mirror tsconfig.json "paths"). */
export const serverAliases = {
  '@modules': r('src/modules'),
  '@shared': r('src/shared'),
  '@infrastructure': r('src/infrastructure'),
  '@workers': r('src/workers'),
  '@events': r('src/events'),
  '@config': r('src/config/config.ts'),
};

/** Unit tests: no external services; infrastructure is mocked. */
export default defineConfig({
  resolve: { alias: serverAliases },
  test: {
    name: 'server-unit',
    environment: 'node',
    include: ['test/unit/**/*.test.ts'],
    setupFiles: ['test/setup/unit-env.ts'],
    restoreMocks: true,
    clearMocks: true,
    testTimeout: 15_000,
    // `npm run test:coverage` (CI) fails below these: a ratchet set just under the measured
    // baseline; raise them as coverage grows, never lower them.
    // Re-baselined 2026-12-12 with the owner's sign-off for Vitest 5, whose AST-based v8 coverage
    // counts many more branches: the same code measured 86.5 % branches on Vitest 3 and 71.2 % on
    // Vitest 5. Baseline on Vitest 5: 84.3 / 73.9 / 81.5 / 85.3 % (statements/branches/functions/lines).
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/bootstrap.ts', 'src/migrate.ts'],
      reporter: ['text-summary', 'html', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: { statements: 84, branches: 73, functions: 81, lines: 85 },
    },
  },
});
