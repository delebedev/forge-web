import { describe, expect, test } from 'bun:test'
import { freePorts, managedPorts, reserveManagedPorts } from './playwright-ports'
import { playwrightEnv } from './playwright-env'

describe('managed Playwright ports', () => {
  test('disposable fixed-code browser servers explicitly disable production abuse budgets', async () => {
    const previous = { ...process.env }
    try {
      process.env['FORGE_WEB_PLAYWRIGHT_SUITE'] = 'product'
      const { default: config } = await import('../../playwright.config')
      const servers = config.webServer
      expect(Array.isArray(servers)).toBe(true)
      if (!Array.isArray(servers)) {
        throw new Error('Expected managed test servers')
      }
      expect(servers[0]?.command).toContain('LEYLINE_WEB_ALLOW_FIXED_LOGIN_CODE=true')
      expect(servers[0]?.command).toContain('LEYLINE_WEB_RATE_LIMIT_ENABLED=false')
    } finally {
      // The config also reserves the suite's ports into the environment.
      for (const key of Object.keys(process.env)) {
        if (!(key in previous)) {
          delete process.env[key]
        }
      }
      Object.assign(process.env, previous)
    }
  })

  test('CI keeps the fixed ports', () => {
    const defaults = { frontend: 15174, backend: 15184 }
    const env: Record<string, string | undefined> = { CI: 'true' }
    expect(reserveManagedPorts(defaults, env)).toEqual(defaults)
    expect(env['FORGE_WEB_PLAYWRIGHT_FRONTEND_PORT']).toBeUndefined()
  })

  test('a local run takes distinct free ports and hands them to the processes it starts', () => {
    const defaults = { frontend: 15174, backend: 15184, preview: 15164, reporting: 15154 }
    const env: Record<string, string | undefined> = { FORGE_WEB_PLAYWRIGHT_PREVIEW_PORT: '15204' }
    const ports = reserveManagedPorts(defaults, env)
    expect(ports.preview).toBe(15204)
    expect(new Set(Object.values(ports)).size).toBe(4)
    expect(ports.frontend).not.toBe(defaults.frontend)
    expect(env['FORGE_WEB_PLAYWRIGHT_BACKEND_PORT']).toBe(String(ports.backend))
    // A worker evaluating the config again inherits the environment and gets the same ports.
    expect(reserveManagedPorts(defaults, env)).toEqual(ports)
  })

  test('a free port never repeats a port a variable pins', () => {
    // Pinning every port one probe returned leaves the next probe nothing but other ports.
    const pinned = freePorts(20)
    const ports = freePorts(20, pinned)
    expect(ports).toHaveLength(20)
    expect(ports.filter((port) => pinned.includes(port))).toEqual([])
  })

  test('retains defaults and supports a separate complete stack', () => {
    const defaults = { frontend: 15174, backend: 15184, preview: 15164, reporting: 15154 }
    expect(managedPorts(defaults, {})).toEqual(defaults)
    expect(
      managedPorts(defaults, {
        FORGE_WEB_PLAYWRIGHT_FRONTEND_PORT: '15214',
        FORGE_WEB_PLAYWRIGHT_BACKEND_PORT: '18214',
        FORGE_WEB_PLAYWRIGHT_PREVIEW_PORT: '15204',
        FORGE_WEB_PLAYWRIGHT_REPORTING_PORT: '15194',
      }),
    ).toEqual({ frontend: 15214, backend: 18214, preview: 15204, reporting: 15194 })
  })

  test.each(['', '0', '1023', '65536', '1.5', '15214; touch /tmp/unexpected', 'NaN'])(
    'rejects invalid port %j before a command is built',
    (port) => {
      expect(() =>
        managedPorts({ frontend: 15174 }, { FORGE_WEB_PLAYWRIGHT_FRONTEND_PORT: port }),
      ).toThrow('must be an integer')
    },
  )

  test('rejects collisions with overridden and default listeners', () => {
    expect(() =>
      managedPorts(
        { frontend: 15174, backend: 15184 },
        {
          FORGE_WEB_PLAYWRIGHT_FRONTEND_PORT: '15184',
        },
      ),
    ).toThrow('must be distinct')
  })

  test('wrapper forwards managed ports while retaining the environment allowlist', () => {
    const variables = {
      FORGE_WEB_PLAYWRIGHT_FRONTEND_PORT: '15214',
      FORGE_WEB_PLAYWRIGHT_BACKEND_PORT: '18214',
      FORGE_WEB_PLAYWRIGHT_PREVIEW_PORT: '15204',
      FORGE_WEB_PLAYWRIGHT_REPORTING_PORT: '15194',
      PRIORITY_DEMO_VIDEO: '1',
      LEYLINE_WEB_PORT: '9999',
    }
    const original = Object.fromEntries(
      Object.keys(variables).map((key) => [key, process.env[key]]),
    )
    try {
      Object.assign(process.env, variables)
      const env = playwrightEnv('gre')
      for (const [key, value] of Object.entries(variables)) {
        if (key === 'LEYLINE_WEB_PORT') {
          expect(env[key]).toBeUndefined()
        } else {
          expect(env[key]).toBe(value)
        }
      }
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) {
          delete process.env[key]
        } else {
          process.env[key] = value
        }
      }
    }
  })
})
