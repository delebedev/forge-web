import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

const manifest = JSON.parse(readFileSync('e2e/suites.json', 'utf8'))

test('each browser spec has one owner, including manual tools', () => {
  const dedicated = [
    'e2e/demo/reel.spec.ts',
    'e2e/product/curated-replays.spec.ts',
    'e2e/product/mobile-challenge-video.spec.ts',
    'e2e/product/screenshots.spec.ts',
    'e2e/engine/attack-tax.spec.ts',
    'e2e/engine/draft-pod.spec.ts',
    'e2e/engine/match-copy.spec.ts',
    'e2e/engine/telemetry.spec.ts',
    'e2e/production/production-smoke.spec.ts',
    'e2e/storybook/screens.spec.ts',
    'e2e/storybook/stories.spec.ts',
  ]
  const specs = readdirSync('e2e', { recursive: true })
    .filter((file) => file.endsWith('.spec.ts'))
    .map((file) => `e2e/${file}`)
  assert.deepEqual([...Object.values(manifest).flat(), ...dedicated].sort(), specs.sort())
  assert.deepEqual(Object.keys(manifest).sort(), ['engine', 'product', 'transport'])
})

// Count the actual Playwright executions, including generated cases and browser projects.
// Each live scenario has a file of its own. The built-page checks never start a game.
for (const [suite, expected] of Object.entries({
  product: ['game-starts', 'deck-journeys', 'draft', ...Array(4).fill('bootstrap')],
  engine: ['resume', 'recovery', 'friends'],
})) {
  test(`${suite} runs just the scenarios in ADR 013`, () => {
    const report = JSON.parse(
      execFileSync(
        process.execPath,
        ['node_modules/@playwright/test/cli.js', 'test', '--list', '--reporter=json'],
        { encoding: 'utf8', env: { ...process.env, FORGE_WEB_PLAYWRIGHT_SUITE: suite } },
      ),
    )
    const files = []
    function visit(group) {
      for (const spec of group.specs) {
        for (const run of spec.tests) {
          assert.equal(run.expectedStatus, 'passed', spec.title)
          files.push(spec.file)
        }
      }
      group.suites?.forEach(visit)
    }
    report.suites.forEach(visit)
    assert.deepEqual(files.sort(), expected.map((name) => `${suite}/${name}.spec.ts`).sort())
  })
}
