import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    pool: 'forks',
    include: ['tests/**/*.test.ts'],
    server: {
      deps: {
        external: ['node:sqlite', /^node:/],
      },
    },
    coverage: {
      reporter: ['text', 'json'],
    },
  },
});
