import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'lessons',
    include: ['src/**/*.test.ts'],
  },
});
