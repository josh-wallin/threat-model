/**
 * vitest.config.js — Vitest configuration for the unit tests (`npm test`).
 *
 * Runs in: Node, read by Vitest when `npm test` or `npm run test:watch` starts.
 * The tests run in the plain Node environment (no browser DOM). `globals: true`
 * makes describe / it / expect available without an import, although the
 * test files also import them. Vitest finds the tests by its default pattern
 * (files that end in .test.js, here tests/*.test.js). tests/setup.js is a
 * helper module that the tests import, not a Vitest setup file.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals:     true
  }
});
