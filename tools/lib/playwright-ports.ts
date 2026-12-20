import { execFileSync } from 'node:child_process'

const portVariables = {
  frontend: 'FORGE_WEB_PLAYWRIGHT_FRONTEND_PORT',
  backend: 'FORGE_WEB_PLAYWRIGHT_BACKEND_PORT',
  preview: 'FORGE_WEB_PLAYWRIGHT_PREVIEW_PORT',
  reporting: 'FORGE_WEB_PLAYWRIGHT_REPORTING_PORT',
} as const

type PortNames = Partial<Record<keyof typeof portVariables, number>>

export function managedPorts<T extends PortNames>(
  defaults: T,
  env: Record<string, string | undefined> = process.env,
): T {
  const ports = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof T & keyof typeof portVariables)[]) {
    const name = portVariables[key]
    const value = env[name]
    if (value !== undefined) {
      if (!/^[0-9]+$/.test(value) || Number(value) < 1024 || Number(value) > 65535) {
        throw new Error(`${name} must be an integer between 1024 and 65535`)
      }
      ports[key] = Number(value) as T[typeof key]
    }
  }
  const values = Object.values(ports)
  if (new Set(values).size !== values.length) {
    throw new Error('Managed Playwright frontend, backend and preview ports must be distinct')
  }
  return ports
}

/**
 * The ports a managed suite's servers listen on. CI keeps the fixed defaults. A local run takes
 * every port the caller did not set from the OS, so checkouts running suites at the same time,
 * or a server a killed run left behind, never hold them. The choice goes into `env`: Playwright
 * evaluates the config again in each worker, and the workers and specs inherit that environment.
 */
export function reserveManagedPorts<T extends PortNames>(
  defaults: T,
  env: Record<string, string | undefined> = process.env,
): T {
  if (!env['CI']) {
    const missing = (Object.keys(defaults) as (keyof typeof portVariables)[]).filter(
      (key) => env[portVariables[key]] === undefined,
    )
    const pinned = (Object.keys(defaults) as (keyof typeof portVariables)[])
      .filter((key) => !missing.includes(key))
      .map((key) => Number(env[portVariables[key]]))
    freePorts(missing.length, pinned).forEach((port, index) => {
      env[portVariables[missing[index]!]] = String(port)
    })
  }
  return managedPorts(defaults, env)
}

// Every listener stays open until all have a port, so the ports are distinct. A port a variable
// pins is not listening yet, so the OS may hand it out: such a port is held and another taken.
const FREE_PORTS_SCRIPT = `
const net = require('node:net')
const count = Number(process.env.FORGE_WEB_FREE_PORTS)
const pinned = new Set(process.env.FORGE_WEB_PINNED_PORTS.split(' ').filter(Boolean).map(Number))
const servers = []
const listen = () => new Promise((resolve, reject) => {
  const server = net.createServer()
  servers.push(server)
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => resolve(server.address().port))
})
;(async () => {
  const ports = []
  while (ports.length < count) {
    const port = await listen()
    if (!pinned.has(port)) ports.push(port)
  }
  process.stdout.write(ports.join(' '))
  servers.forEach((server) => server.close())
})()
`

/** Distinct loopback ports the OS reports free; a config loads synchronously, so a child asks. */
export function freePorts(count: number, pinned: number[] = []): number[] {
  if (count === 0) {
    return []
  }
  const output = execFileSync(process.execPath, ['-e', FREE_PORTS_SCRIPT], {
    env: {
      ...process.env,
      FORGE_WEB_FREE_PORTS: String(count),
      FORGE_WEB_PINNED_PORTS: pinned.join(' '),
    },
    encoding: 'utf8',
  })
  return output.trim().split(' ').map(Number)
}
