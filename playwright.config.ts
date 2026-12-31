import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test'

import { reserveManagedPorts } from './tools/lib/playwright-ports'
import { assertReleaseShipsWasm, requestedEngineBrowser } from './tools/lib/engine-browser'

const suite = process.env['FORGE_WEB_PLAYWRIGHT_SUITE']

const IPAD_VIEWPORT = { width: 1024, height: 1366 }

// e2e/suites.json lists the specs of each CI suite; CI selection reads the same file.
const suiteSpecs = JSON.parse(
  readFileSync(new URL('./e2e/suites.json', import.meta.url), 'utf8'),
) as Record<'product' | 'transport' | 'engine', string[]>

function suiteMatch(name: keyof typeof suiteSpecs): RegExp {
  const files = suiteSpecs[name].map((file) => file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`/(?:${files.join('|')})$`)
}

const standaloneConfig = defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://localhost:5173',
    viewport: { width: 1280, height: 800 },
    // 2× for retina-quality screenshots
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  },
  projects: [
    {
      name: 'chromium',
      testMatch: /screenshots\.spec\.ts/,
      use: { browserName: 'chromium', channel: 'chromium' },
    },
    {
      name: 'ipad',
      testMatch: /screenshots\.spec\.ts/,
      use: {
        browserName: 'chromium',
        channel: 'chromium',
        viewport: IPAD_VIEWPORT,
      },
    },
  ],
  // Expect servers already running.
  webServer: undefined,
})

function makeSmokeConfig({
  name,
  testMatch,
  timeout,
  frontendPort,
  webPort,
  builtFrontendPort,
}: {
  name: string
  testMatch: string | RegExp
  timeout: number
  frontendPort: number
  webPort: number
  builtFrontendPort?: number
}): PlaywrightTestConfig {
  if (suite === name) {
    const ports = reserveManagedPorts({
      frontend: frontendPort,
      backend: webPort,
      ...(builtFrontendPort ? { preview: builtFrontendPort } : {}),
    })
    frontendPort = ports.frontend
    webPort = ports.backend
    builtFrontendPort = ports.preview
  }
  // Env names are ServerConfigResolver's mechanical section.field -> LEYLINE_SECTION_FIELD
  // mapping (e.g. web.port -> LEYLINE_WEB_PORT). paths.state isolates each suite's
  // player.db under a throwaway directory instead of the shared dev state dir.
  const stateDir =
    process.env['FORGE_WEB_PLAYWRIGHT_STATE_DIR'] ??
    `/tmp/forge-web-${name}-${webPort}-${process.pid}-${Date.now()}-state`
  const frontendDist = process.env['FORGE_WEB_FRONTEND_DIST']
  const serverCommand = process.env['FORGE_WEB_SERVER_DIST']
    ? 'bash tools/ci/run-ci-server.sh'
    : 'bun server/main.ts'
  const serverLog = `/tmp/forge-web-${name}-${webPort}-${process.pid}-web.log`
  const journeyBrowser = requestedEngineBrowser()
  const reportingDsn = process.env['VITE_SENTRY_DSN']?.trim() ?? ''
  const operatorToken = `forge-web-${name}-operator-secret-1234567890`
  const friends =
    name === 'engine' ? `LEYLINE_WEB_FRIENDS_PREVIEW_ORIGIN=http://127.0.0.1:${frontendPort} ` : ''
  const serverPid = `${stateDir}/server.pid`
  // A test restarts the engine suite's server by stopping it: after a clean exit it starts again.
  const runServer =
    name === 'engine'
      ? `bash -c "mkdir -p ${stateDir}; echo \\$\\$ > ${serverPid}; exec ${serverCommand}"; do :; done`
      : serverCommand
  const loop = name === 'engine' ? 'while ' : ''
  const webCommand = `bash -lc 'set -o pipefail; ${loop}${friends}LEYLINE_WEB_BROWSER_ERRORS_DSN=${reportingDsn} LEYLINE_WEB_PORT=${webPort} LEYLINE_WEB_LOGIN_CODE=123456 LEYLINE_WEB_ALLOW_FIXED_LOGIN_CODE=true LEYLINE_WEB_RATE_LIMIT_ENABLED=false LEYLINE_WEB_AUTH_SECRET=forge-web-${name}-test-secret-1234567890 LEYLINE_WEB_REPLAY_OPERATOR_TOKEN=${operatorToken} LEYLINE_PATHS_STATE="${stateDir}" ${runServer} 2>&1 | tee ${serverLog} >&2'`

  return defineConfig({
    metadata: { serverLog, serverPid, reportingDsn, operatorToken },
    testDir: './e2e',
    testMatch,
    timeout,
    retries: 0,
    reporter: process.env['FORGE_CI_REPORT_DIR']
      ? [
          ['line'],
          ['junit', { outputFile: `${process.env['FORGE_CI_REPORT_DIR']}/${name}/junit.xml` }],
          ['json', { outputFile: `${process.env['FORGE_CI_REPORT_DIR']}/${name}/timings.json` }],
        ]
      : [['list']],
    use: {
      baseURL: `http://127.0.0.1:${frontendPort}`,
      actionTimeout: name === 'product' || name === 'engine' ? 15_000 : 0,
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
      trace: 'retain-on-failure',
    },
    projects: [
      {
        // `FORGE_WEB_ENGINE_BROWSER` runs the journeys in Firefox or WebKit instead; CI stays on
        // Chromium.
        name: journeyBrowser,
        use: {
          ...(journeyBrowser === 'chromium'
            ? { browserName: 'chromium' as const, channel: 'chromium' }
            : { browserName: journeyBrowser }),
        },
      },
    ],
    webServer: [
      {
        command: webCommand,
        url: `http://127.0.0.1:${webPort}/api/health`,
        timeout: 120_000,
        reuseExistingServer: false,
      },
      {
        command: `LEYLINE_WEBDOOR_URL=http://127.0.0.1:${webPort} node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${frontendPort} --strictPort`,
        // Vite logs why it reloads pages, which explains a test's lost page context.
        stdout: 'pipe',
        url: `http://127.0.0.1:${frontendPort}`,
        timeout: 60_000,
        reuseExistingServer: false,
      },
      ...(builtFrontendPort
        ? [
            {
              command: `${frontendDist ? '' : 'bun run build && '}LEYLINE_WEBDOOR_URL=http://127.0.0.1:${webPort} node node_modules/vite/bin/vite.js preview --outDir "$PREVIEW_DIST" --host 127.0.0.1 --port ${builtFrontendPort} --strictPort`,
              env: { PREVIEW_DIST: resolve(frontendDist ?? 'dist') },
              url: `http://127.0.0.1:${builtFrontendPort}`,
              timeout: 60_000,
              reuseExistingServer: false,
            },
          ]
        : []),
    ],
  })
}

const challengeVideoBase = makeSmokeConfig({
  name: 'challenge-video',
  testMatch: /mobile-challenge-video\.spec\.ts/,
  timeout: 90_000,
  frontendPort: 4173,
  webPort: 8173,
})

const screenshotsBase = makeSmokeConfig({
  name: 'screenshots',
  testMatch: /screenshots\.spec\.ts/,
  timeout: 60_000,
  frontendPort: 15177,
  webPort: 15187,
})

const engineBase = makeSmokeConfig({
  name: 'engine',
  testMatch: suiteMatch('engine'),
  timeout: 300_000,
  frontendPort: 15183,
  webPort: 15193,
})

const engineBenchBase = makeSmokeConfig({
  name: 'engine-bench',
  testMatch: /engine\/benchmark\.bench\.ts/,
  timeout: 1_800_000,
  frontendPort: 15195,
  webPort: 15196,
})

/**
 * The engine journeys run in Chrome unless `FORGE_WEB_ENGINE_BROWSER` names Chromium, Firefox or
 * WebKit. They need a release with the Wasm engine.
 */
function engineProject() {
  // Listing the tests needs no engine.
  if (
    (suite === 'engine' ||
      suite === 'engine-bench' ||
      suite === 'attack-tax' ||
      suite === 'draft-pod' ||
      suite === 'match-copy') &&
    !process.argv.includes('--list')
  ) {
    assertReleaseShipsWasm('client/public/browser-engine/release.json')
  }
  const browser = process.env['FORGE_WEB_ENGINE_BROWSER'] ? requestedEngineBrowser() : 'chrome'
  return {
    name: browser,
    use: {
      ...(browser === 'chrome' || browser === 'chromium'
        ? {
            browserName: 'chromium' as const,
            channel: browser,
            launchOptions: {
              args: ['--host-resolver-rules=MAP forgeweb.app 127.0.0.1'],
            },
          }
        : { browserName: browser }),
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
      ...engineDevice(),
      video: process.env['BROWSER_ENGINE_VIDEO'] === '1' ? ('on' as const) : ('off' as const),
    },
  }
}

/**
 * `FORGE_WEB_ENGINE_DEVICE=iphone|ipad|android` plays the engine journeys as that device: its
 * viewport, touch and user agent, in whichever browser runs them.
 */
function engineDevice() {
  const device = process.env['FORGE_WEB_ENGINE_DEVICE']
  if (!device) {
    return {}
  }
  const descriptor = {
    iphone: devices['iPhone 13'],
    ipad: devices['iPad Pro 11'],
    android: devices['Pixel 7'],
  }[device]
  if (!descriptor) {
    throw new Error('FORGE_WEB_ENGINE_DEVICE must be iphone, ipad or android')
  }
  const { defaultBrowserType: _browser, ...use } = descriptor
  // Firefox has no mobile emulation.
  return process.env['FORGE_WEB_ENGINE_BROWSER'] === 'firefox'
    ? { ...use, isMobile: undefined }
    : use
}

const transportPort =
  suite === 'transport' ? reserveManagedPorts({ frontend: 15182 }).frontend : 15182

const managedConfigs: Record<string, PlaywrightTestConfig> = {
  // The deployed site through its public edge (`bun run production:smoke`); starts no server.
  production: defineConfig({
    testDir: './e2e/production',
    testMatch: /production-smoke\.spec\.ts/,
    timeout: 300_000,
    globalTimeout: 360_000,
    retries: 0,
    outputDir: process.env['FORGE_WEB_PRODUCTION_OUTPUT_DIR'],
    reporter: process.env['CI'] ? [['github'], ['list']] : [['list']],
    // The line to the site can be slow, and Playwright's own 5 s would fail a release for that: the deck
    // list loads 6 MB of card data first, on every visit, since a page with routes has no HTTP cache.
    expect: { timeout: 60_000 },
    use: {
      baseURL: process.env['FORGE_WEB_PRODUCTION_URL'] ?? 'https://forgeweb.app',
      actionTimeout: 30_000,
      navigationTimeout: 60_000,
      viewport: { width: 1280, height: 800 },
      colorScheme: 'dark',
      // A trace would hold every engine object body (about 100 MB) and take minutes to write, and
      // the spec keeps its own failure screenshot with card art masked.
      screenshot: 'off',
    },
    projects: [{ name: 'chromium', use: { browserName: 'chromium', channel: 'chromium' } }],
  }),
  transport: defineConfig({
    testDir: './e2e',
    testMatch: suiteMatch('transport'),
    timeout: 30_000,
    retries: 0,
    use: {
      baseURL: `http://127.0.0.1:${transportPort}`,
      viewport: { width: 1280, height: 800 },
      trace: 'retain-on-failure',
    },
    // `FORGE_WEB_ENGINE_BROWSER` runs these in Firefox or WebKit; CI stays on Chromium.
    projects: [
      requestedEngineBrowser() === 'chromium'
        ? { name: 'chromium', use: { browserName: 'chromium', channel: 'chromium' } }
        : { name: requestedEngineBrowser(), use: { browserName: requestedEngineBrowser() } },
    ],
    reporter: process.env['FORGE_CI_REPORT_DIR']
      ? [
          ['line'],
          ['junit', { outputFile: `${process.env['FORGE_CI_REPORT_DIR']}/transport/junit.xml` }],
          ['json', { outputFile: `${process.env['FORGE_CI_REPORT_DIR']}/transport/timings.json` }],
        ]
      : [['list']],
    webServer: {
      command: `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${transportPort} --strictPort`,
      url: `http://127.0.0.1:${transportPort}`,
      timeout: 60_000,
      reuseExistingServer: false,
    },
  }),
  telemetry: makeSmokeConfig({
    name: 'telemetry',
    testMatch: /engine\/telemetry\.spec\.ts/,
    timeout: 300_000,
    frontendPort: 15183,
    webPort: 15193,
  }),
  screenshots: defineConfig({
    ...screenshotsBase,
    projects: [
      {
        name: 'chromium',
        use: { browserName: 'chromium', channel: 'chromium' },
      },
      {
        name: 'ipad',
        use: {
          browserName: 'chromium',
          channel: 'chromium',
          viewport: IPAD_VIEWPORT,
        },
      },
    ],
  }),
  product: makeSmokeConfig({
    name: 'product',
    testMatch: suiteMatch('product'),
    timeout: 60_000,
    frontendPort: 15174,
    webPort: 15184,
    builtFrontendPort: 15164,
  }),
  'challenge-video': defineConfig({
    ...challengeVideoBase,
    outputDir: process.env['CHALLENGE_VIDEO_OUTPUT_DIR'],
    use: {
      ...challengeVideoBase.use,
      ...devices['iPhone 13'],
      browserName: 'chromium',
      channel: 'chromium',
      colorScheme: 'dark',
    },
    projects: [
      {
        name: 'iphone',
        use: { browserName: 'chromium', channel: 'chromium' },
      },
    ],
  }),
  engine: defineConfig({
    ...engineBase,
    outputDir: process.env['BROWSER_ENGINE_OUTPUT_DIR'],
    preserveOutput: 'always',
    projects: [engineProject()],
  }),
  'draft-pod': defineConfig({
    ...engineBase,
    testMatch: /engine\/draft-pod\.spec\.ts/,
    projects: [engineProject()],
  }),
  'match-copy': defineConfig({
    ...engineBase,
    testMatch: /engine\/match-copy\.spec\.ts/,
    projects: [engineProject()],
  }),
  'attack-tax': defineConfig({
    ...engineBase,
    testMatch: /engine\/attack-tax\.spec\.ts/,
    outputDir: process.env['BROWSER_ENGINE_OUTPUT_DIR'],
    preserveOutput: 'always',
    projects: [engineProject()],
  }),
  'engine-bench': defineConfig({
    ...engineBenchBase,
    workers: 1,
    outputDir: process.env['BROWSER_ENGINE_OUTPUT_DIR'],
    projects: [engineProject()],
  }),
}

if (suite && !managedConfigs[suite]) {
  throw new Error(`Unknown FORGE_WEB_PLAYWRIGHT_SUITE: ${suite}`)
}

export default suite ? managedConfigs[suite]! : standaloneConfig
