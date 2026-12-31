import { defineConfig } from '@playwright/test'
import { reserveManagedPorts } from '../../tools/lib/playwright-ports'
import { deviceProfiles } from '../../.storybook/device-profiles.mts'
import { liveURL } from './catalogue'

const port = liveURL ? undefined : reserveManagedPorts({ frontend: 14241 }).frontend
const baseURL = liveURL || `http://127.0.0.1:${port}`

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
    viewport: deviceProfiles.desktop.screen,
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
