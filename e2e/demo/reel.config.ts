import { defineConfig } from '@playwright/test'

/**
 * Standalone Playwright config for the demo reel. It starts no servers: scripts/dev/demo-reel.ts
 * starts the product server and Vite for the chosen worktree and passes REEL_BASE_URL.
 * Chromium runs headed so the recording shows the page as a player's browser renders it.
 */
const profile = process.env['REEL_PROFILE'] ?? 'desktop'

export default defineConfig({
  testDir: '.',
  testMatch: /reel\.spec\.ts/,
  timeout: 360_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  outputDir: process.env['REEL_PW_OUTPUT'] ?? 'test-results/demo-reel/.pw',
  use: {
    baseURL: process.env['REEL_BASE_URL'] ?? 'http://127.0.0.1:15411',
    headless: false,
    channel: 'chromium',
  },
  projects: [{ name: profile }],
})
