import { afterEach, expect, it } from 'bun:test'
import {
  browserHint,
  browserPreflight,
  browserWayOut,
  reportUnsupportedBrowser,
  resetUnsupportedReportForTest,
  UPDATE_BROWSER,
  type BrowserCapabilities,
} from './browser-support'
import { deviceClass } from './browser-runtime'

const capable: BrowserCapabilities = {
  secureContext: true,
  hostname: 'forge.example',
  worker: true,
  wasm: true,
  wasmEngine: true,
  faultyWasmCasts: null,
  subtleCrypto: true,
}

let restoreWindow: (() => void) | null = null

afterEach(() => {
  resetUnsupportedReportForTest()
  restoreWindow?.()
  restoreWindow = null
})

function captureEvents() {
  const events: { name: string; data?: Record<string, unknown> }[] = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: { getItem: () => 'true' },
      umami: {
        track: (name: string, data?: Record<string, unknown>) => events.push({ name, data }),
        identify: () => undefined,
      },
    },
  })
  restoreWindow = () => {
    if (previous) {
      Object.defineProperty(globalThis, 'window', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
  return events
}

it('tells a browser without WasmGC and exception handling to update', () => {
  expect(UPDATE_BROWSER).toBe("This browser can't run the game. Update it, or use Chrome.")
  expect(browserPreflight(capable)).toBeNull()
  expect(browserPreflight({ ...capable, wasmEngine: false })).toEqual({
    reason: 'missing-engine-apis',
    capability: 'wasm-gc',
    message: UPDATE_BROWSER,
  })
  // No WebAssembly at all reads the same to the player.
  expect(browserPreflight({ ...capable, wasm: false, wasmEngine: false })).toMatchObject({
    capability: 'wasm',
    message: UPDATE_BROWSER,
  })
})

it('tells iOS 18.4 and 18.5 to update iOS rather than the browser', () => {
  const failure = browserPreflight({ ...capable, faultyWasmCasts: '18.5' })
  expect(failure).toMatchObject({ reason: 'missing-engine-apis', capability: 'wasm-cast' })
  expect(failure?.message).toContain('iOS 18.5')
  expect(failure?.message).toContain('Software Update')
})

it('reports an unsupported browser once per page, and never an insecure context', () => {
  const events = captureEvents()
  const sent: object[] = []
  const send = (message: object) => void sent.push(message)
  reportUnsupportedBrowser(
    browserPreflight({ ...capable, secureContext: false, wasmEngine: false }),
    send,
  )
  reportUnsupportedBrowser(null, send)
  expect(events).toEqual([])
  expect(sent).toEqual([])

  const failure = browserPreflight({ ...capable, wasmEngine: false })
  reportUnsupportedBrowser(failure, send)
  reportUnsupportedBrowser(failure, send)
  expect(sent).toEqual([
    expect.objectContaining({ event: 'browser.unsupported', capability: 'wasm-gc' }),
  ])
  expect(events).toEqual([
    {
      name: 'engine-unsupported',
      data: expect.objectContaining({ capability: 'wasm-gc', device_class: 'desktop' }),
    },
  ])
})

const WEBKIT = 'AppleWebKit/605.1.15 (KHTML, like Gecko)'
const IPHONE = `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ${WEBKIT}`
const IPAD = `Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) ${WEBKIT}`
const MAC = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${WEBKIT}`
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0'

const SMALL_BOARD =
  "We're still improving the four-player board for phones and tablets, so it may feel cramped."

it('tells Safari 26 on an iPhone or iPad to update, in every setup', () => {
  const iphone = { userAgent: `${IPHONE} Version/26.1 Mobile/15E148 Safari/604.1` }
  const ipads = [
    { userAgent: `${IPAD} Version/26.0.1 Mobile/15E148 Safari/604.1`, maxTouchPoints: 5 },
    // iPadOS asking for desktop sites.
    { userAgent: `${MAC} Version/26.1 Safari/605.1.15`, maxTouchPoints: 5 },
  ]
  for (const [place, board] of [
    ['duel', ''],
    ['four-player', ` ${SMALL_BOARD}`],
  ] as const) {
    expect(browserHint(place, iphone)).toBe(
      `Safari 26 often closes games before they end. Updating to iOS 27 helps.${board}`,
    )
    for (const ipad of ipads) {
      expect(browserHint(place, ipad)).toBe(
        `Safari 26 often closes games before they end. If your iPad can update to iPadOS 27, that helps.${board}`,
      )
    }
  }
})

it('gives an iPhone asking for desktop sites the iPhone line', () => {
  const nav = { userAgent: `${MAC} Version/26.1 Safari/605.1.15`, maxTouchPoints: 5 }
  expect(browserHint('duel', nav, { width: 390, height: 844 })).toBe(
    'Safari 26 often closes games before they end. Updating to iOS 27 helps.',
  )
  expect(browserHint('duel', nav, { width: 744, height: 1133 })).toContain('iPadOS 27')
})

it('says four-player games are slower in desktop Firefox, and tells a Firefox host at a table', () => {
  const firefox = { userAgent: FIREFOX, maxTouchPoints: 0 }
  expect(browserHint('duel', firefox)).toBeNull()
  expect(browserHint('four-player', firefox)).toBe(
    'Four-player games run slower in Firefox. Chrome or Edge is faster.',
  )
  expect(browserHint('four-player-table', firefox)).toBe(
    "You're hosting in Firefox, where four-player games run slower. Chrome or Edge is faster.",
  )
})

it.each([
  ['Safari 27 on iPhone', `${IPHONE} Version/27.0 Mobile/15E148 Safari/604.1`, 5],
  ['Safari 27 on iPad', `${MAC} Version/27.0 Safari/605.1.15`, 5],
  ['Safari 26 on Mac', `${MAC} Version/26.1 Safari/605.1.15`, 0],
  ['Chrome on iPhone', `${IPHONE} CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1`, 5],
  ['Edge on iPhone', `${IPHONE} Version/26.0 EdgiOS/143.0.3650.75 Mobile/15E148 Safari/604.1`, 5],
  ['Firefox on iPhone', `${IPHONE} FxiOS/146.0 Mobile/15E148 Safari/605.1.15`, 5],
  ['Firefox on Android', 'Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0', 5],
  [
    'Chrome on Windows',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
    0,
  ],
])('says nothing in %s', (_, userAgent, maxTouchPoints) => {
  expect(browserHint('duel', { userAgent, maxTouchPoints })).toBeNull()
})

const PHONE_SCREEN = { width: 390, height: 844 }
const TABLET_SCREEN = { width: 820, height: 1180 }
const ANDROID =
  'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36'

it.each([
  ['an iPhone', 'phone', `${IPHONE} Version/27.0 Mobile/15E148 Safari/604.1`, 5, PHONE_SCREEN],
  ['an iPhone as a Mac', 'phone', `${MAC} Version/27.0 Safari/605.1.15`, 5, PHONE_SCREEN],
  ['an iPad as a Mac', 'tablet', `${MAC} Version/27.0 Safari/605.1.15`, 5, TABLET_SCREEN],
  ['an Android phone on its side', 'phone', ANDROID, 5, { width: 915, height: 412 }],
  ['an Android tablet', 'tablet', ANDROID, 5, { width: 1280, height: 800 }],
  ['a Mac', 'desktop', `${MAC} Version/27.0 Safari/605.1.15`, 0, { width: 1512, height: 982 }],
  ['a small desktop window', 'desktop', FIREFOX, 0, { width: 1024, height: 500 }],
] as const)('tells %s from others, and warns its player only off a computer', (...device) => {
  const [, expected, userAgent, maxTouchPoints, screen] = device
  const nav = { userAgent, maxTouchPoints }
  expect(deviceClass(nav, screen)).toBe(expected)
  const warning = browserHint('table', nav, screen)
  if (expected === 'desktop') {
    expect(warning).toBeNull()
    expect(browserHint('draft-opponents', nav, screen)).toBeNull()
    expect(browserHint('four-player', nav, screen) ?? '').not.toContain(SMALL_BOARD)
  } else {
    expect(browserHint('draft-opponents', nav, screen)).toContain('the screen on')
    expect(browserHint('four-player', nav, screen)).toBe(SMALL_BOARD)
    expect(warning).toContain('Keep this page open and the screen on')
    expect(browserHint('four-player-table', nav, screen)).toBe(warning)
  }
})

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)'
const TO_CHROME = 'update it, or use Chrome.'
const UPDATE_ONLY = 'update it to the latest version.'
const settings = (system: string) => `update ${system} in Settings > General > Software Update.`

it.each([
  ['Firefox', { userAgent: FIREFOX }, TO_CHROME],
  ['Safari on a Mac', { userAgent: `${MAC} Version/17.6 Safari/605.1.15` }, TO_CHROME],
  ['Edge', { userAgent: `${CHROME} Chrome/109.0.0.0 Safari/537.36 Edg/109.0.0.0` }, TO_CHROME],
  [
    'Brave, which hides in the user agent',
    {
      userAgent: `${CHROME} Chrome/118.0.0.0 Safari/537.36`,
      userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Brave' }] },
    },
    TO_CHROME,
  ],
  [
    'Chrome',
    {
      userAgent: `${CHROME} Chrome/118.0.0.0 Safari/537.36`,
      userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Google Chrome' }] },
    },
    UPDATE_ONLY,
  ],
  [
    'Chrome without client hints',
    { userAgent: `${CHROME} Chrome/80.0.3987.87 Mobile Safari/537.36` },
    UPDATE_ONLY,
  ],
  [
    'Samsung Internet without client hints',
    {
      userAgent:
        'Mozilla/5.0 (Linux; Android 11; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/14.0 Chrome/87.0.4280.141 Mobile Safari/537.36',
    },
    TO_CHROME,
  ],
  [
    'an iPhone',
    { userAgent: `${IPHONE} Version/18.2 Mobile/15E148 Safari/604.1` },
    settings('iOS'),
  ],
  [
    'Chrome on an iPhone',
    { userAgent: `${IPHONE} CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1` },
    settings('iOS'),
  ],
  [
    'an iPad asking for desktop sites',
    { userAgent: `${MAC} Version/17.6 Safari/605.1.15`, maxTouchPoints: 5 },
    settings('iPadOS'),
  ],
])('gives %s one way out', (_, nav, expected) => {
  expect(browserWayOut(nav, { width: 820, height: 1180 })).toBe(expected)
})
