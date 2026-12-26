/** Run a managed Playwright suite, forwarding filters and options to real Node. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLAYWRIGHT_CLI, playwrightEnv } from '../lib/playwright-env'

const [suite, ...args] = Bun.argv.slice(2)
if (!suite) {
  console.error('usage: bun run e2e <suite> [playwright args]')
  process.exit(1)
}

const env = playwrightEnv(suite)
const state = mkdtempSync(join(tmpdir(), `forge-web-${suite}-`))
env['FORGE_WEB_PLAYWRIGHT_STATE_DIR'] = state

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
} finally {
  rmSync(state, { recursive: true, force: true })
}
