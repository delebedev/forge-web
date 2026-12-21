import { afterEach, expect, it } from 'bun:test'
import {
  browserPreflight,
  reportUnsupportedBrowser,
  resetUnsupportedReportForTest,
  UPDATE_BROWSER,
  type BrowserCapabilities,
} from './browser-support'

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
  reportUnsupportedBrowser(
    browserPreflight({ ...capable, secureContext: false, wasmEngine: false }),
  )
  reportUnsupportedBrowser(null)
  expect(events).toEqual([])

  const failure = browserPreflight({ ...capable, wasmEngine: false })
  reportUnsupportedBrowser(failure)
  reportUnsupportedBrowser(failure)
  expect(events).toEqual([
    {
      name: 'engine-unsupported',
      data: expect.objectContaining({ capability: 'wasm-gc', device_class: 'desktop' }),
    },
  ])
})
