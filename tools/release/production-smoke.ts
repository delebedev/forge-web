/**
 * Plays the production smoke (`e2e/production/production-smoke.spec.ts`) against the deployed site.
 *
 *   bun run production:smoke [--release <commit>] [--url <origin>] [playwright args]
 *
 * `--release` fails unless the site serves that commit's release manifest; `--url` points it at
 * another deployment, such as a local preview (default https://forgeweb.app). `FORGE_WEB_TRIAL_CODE`
 * is the login code of a release's trial copy; with it the smoke also signs in and saves a deck.
 */
import { PLAYWRIGHT_CLI, playwrightEnv } from '../lib/playwright-env'

const args = Bun.argv.slice(2)
function option(name: string): string | undefined {
  const index = args.indexOf(name)
  if (index < 0) {
    return undefined
  }
  const [, value] = args.splice(index, 2)
  if (!value) {
    throw new Error(`${name} needs a value`)
  }
  return value
}

const release = option('--release') ?? process.env['FORGE_WEB_EXPECT_RELEASE']
const url = option('--url') ?? process.env['FORGE_WEB_PRODUCTION_URL']
const proc = Bun.spawn({
  cmd: ['node', PLAYWRIGHT_CLI, 'test', ...args],
  cwd: import.meta.dir + '/../..',
  stdout: 'inherit',
  stderr: 'inherit',
  stdin: 'inherit',
  env: playwrightEnv('production', {
    FORGE_WEB_EXPECT_RELEASE: release || undefined,
    FORGE_WEB_PRODUCTION_URL: url || undefined,
    FORGE_WEB_TRIAL_CODE: process.env['FORGE_WEB_TRIAL_CODE'],
    FORGE_WEB_PRODUCTION_OUTPUT_DIR: process.env['FORGE_WEB_PRODUCTION_OUTPUT_DIR'],
  }),
})
process.exit(await proc.exited)
