import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    // Completion dates are local dates, so the results must not depend on the machine's time zone.
    env: { TZ: 'Asia/Tokyo' }
  }
})
