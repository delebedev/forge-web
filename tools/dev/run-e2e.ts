/** Run a managed Playwright suite, forwarding filters and options to real Node. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLAYWRIGHT_CLI, playwrightEnv } from '../lib/playwright-env'

const [suite, ...args] = Bun.argv.slice(2)
if (!suite) {
  console.error('usage: bun run e2e <suite> [playwright args]')
  process.exit(1)
}

const inspectOnly = args.some((arg) => ['--help', '-h', '--list'].includes(arg))
const catalogRun = suite === 'forge-catalog' && !inspectOnly
const env = playwrightEnv(suite)
const temporary = (name: string) => mkdtempSync(join(tmpdir(), `forge-web-${name}-`))

// Product runs discard their database. Catalog runs retain both the database and
// artifacts so a failed catalog check can be inspected after Playwright exits.
if (suite === 'product' || catalogRun) {
  env['FORGE_WEB_PLAYWRIGHT_STATE_DIR'] = temporary(suite)
}
if (catalogRun) {
  env['FORGE_CATALOG_OUTPUT_DIR'] = temporary('forge-catalog-artifacts')
}

try {
  const proc = Bun.spawn({
    cmd: ['node', PLAYWRIGHT_CLI, 'test', ...args],
    cwd: import.meta.dir + '/../..',
    stdout: 'inherit',
    stderr: 'inherit',
    stdin: 'inherit',
    env,
  })
  process.exitCode = await proc.exited

  if (catalogRun) {
    const state = env['FORGE_WEB_PLAYWRIGHT_STATE_DIR']!
    console.log(`Forge catalog state: ${state}`)
    console.log(`Forge catalog artifacts: ${env['FORGE_CATALOG_OUTPUT_DIR']}`)
    if (process.exitCode === 0 && !existsSync(join(state, 'player.db'))) {
      throw new Error(`Forge catalog proof did not create ${join(state, 'player.db')}`)
    }
  }
} finally {
  if (suite === 'product') {
    rmSync(env['FORGE_WEB_PLAYWRIGHT_STATE_DIR']!, { recursive: true, force: true })
  }
}
