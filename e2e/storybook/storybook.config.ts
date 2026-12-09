import { defineConfig } from '@playwright/test'

// Renders every story of the built catalogue (`bun run build-storybook`) in each of its modes.
export default defineConfig({
  testDir: '.',
  testMatch: 'stories.spec.ts',
  timeout: 30_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:14241',
    viewport: { width: 1440, height: 900 },
    browserName: 'chromium',
    channel: 'chromium',
    colorScheme: 'dark',
  },
  webServer: {
    command: 'python3 -m http.server 14241 --bind 127.0.0.1 --directory storybook-static',
    url: 'http://127.0.0.1:14241/index.json',
    // Playwright starts the server from this directory; the catalogue builds at the repository root.
    cwd: '../..',
    reuseExistingServer: false,
  },
})
