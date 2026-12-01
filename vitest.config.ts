import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Timing-based API tests flake when page drawing and OCR run in parallel with them (ADR-049, phase 3).
    maxWorkers: 4,
    projects: ['packages/*', 'apps/api', 'apps/web'],
  },
});
