import { defineConfig } from '@playwright/test'
import { reserveManagedPorts } from '../../tools/lib/playwright-ports'
import { liveURL } from './catalogue'

const port = liveURL ? undefined : reserveManagedPorts({ frontend: 14241 }).frontend
const baseURL = liveURL || `http://127.0.0.1:${port}`

// Renders every story of the built catalogue (`bun run build-storybook`) in each of its modes.
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 30_000,
  retries: 0,
  fullyParallel: true,
  workers: 2,
  reporter: process.env['CI']
    ? [['dot'], ['junit', { outputFile: '../../test-results/storybook/junit.xml' }]]
    : 'list',
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    browserName: 'chromium',
    channel: 'chromium',
    colorScheme: 'dark',
  },
  webServer: liveURL
    ? undefined
    : {
        command: `python3 -m http.server ${port} --bind 127.0.0.1 --directory storybook-static`,
        url: `${baseURL}/index.json`,
        // Playwright starts the server from this directory; the catalogue builds at the repository root.
        cwd: '../..',
        reuseExistingServer: false,
      },
})
