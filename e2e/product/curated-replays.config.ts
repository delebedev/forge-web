import { defineConfig } from '@playwright/test'
import { reserveManagedPorts } from '../../scripts/lib/playwright-ports'

const port = reserveManagedPorts({ frontend: 14231 }).frontend

export default defineConfig({
  testDir: '.',
  testMatch: 'curated-replays.spec.ts',
  timeout: 30_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1440, height: 900 },
    browserName: 'chromium',
    channel: 'chromium',
    colorScheme: 'dark',
  },
  webServer: {
    command: `bun run preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
})
