// The engine suite is a fixed list (docs/adr/013-prove-claims-at-the-lowest-layer.md). A new test
// replaces one here, moves down a layer, or takes the `@nightly` tag.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { suites } from './ci-browser-selection.mjs'
import { measuredSeconds } from './ci-lanes.mjs'

const MAX_TESTS = 10
const MAX_SECONDS = 300
// Test time alone (Web CI run 51120710633); the lane's own allowance also covers installing WebKit.
const WEBKIT_RESUME_TEST_SECONDS = 67
const RESUME = 'a reloaded match page resumes the match (constructed turn 2)'
const LIST = [
  'core.spec.ts: browser play is the lazy default and opens both shared match formats',
  'core.spec.ts: a corrupt module offers a retry that plays on a fresh worker',
  'diagnostics.spec.ts: a bug report carries a replay that opens',
  'friends.spec.ts: signed-out friends keep private hands through guest reload and agree to exchange decks',
  'recovery.spec.ts: recover after the engine worker dies (puzzle growth-curve-v1)',
  `resume.spec.ts: ${RESUME}`,
  'resume.spec.ts: a closed match is offered on the next visit, and resumes',
  'stale-page.spec.ts: a page the live engine refuses reloads once and starts the game there',
]

const HELP =
  'The engine suite is a fixed list: see docs/adr/013-prove-claims-at-the-lowest-layer.md. ' +
  'Prove the claim in a lower layer, replace a test on the list, or tag the test @nightly.'

function listed(env = {}) {
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      ['node_modules/@playwright/test/cli.js', 'test', '--list', '--reporter=json'],
      {
        encoding: 'utf8',
        maxBuffer: 1 << 26,
        env: { ...process.env, FORGE_WEB_PLAYWRIGHT_SUITE: 'engine', ...env },
      },
    ),
  )
  const titles = []
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      if (suites.engine.includes(`e2e/${spec.file}`)) {
        titles.push(`${spec.file.replace('engine/', '')}: ${spec.title}`)
      }
    }
    suite.suites?.forEach(walk)
  }
  report.suites.forEach(walk)
  return titles.sort()
}

test('the engine suite is the fixed list', () => {
  assert.deepEqual(listed(), LIST.toSorted(), HELP)
  // The same resume runs once more, in WebKit at phone size.
  assert.ok(LIST.length + 1 <= MAX_TESTS, HELP)
  const workflow = readFileSync('.github/workflows/web-ci.yml', 'utf8')
  const pattern = /-g "(resumes the match [^"]+)"/.exec(workflow)[1].replaceAll('\\\\', '\\')
  assert.match(RESUME, new RegExp(pattern))
})

test('the engine suite stays under five minutes', () => {
  const { seconds } = measuredSeconds()
  const total = suites.engine.reduce(
    (sum, file) => sum + (seconds[file] ?? Infinity),
    WEBKIT_RESUME_TEST_SECONDS,
  )
  assert.ok(total <= MAX_SECONDS, `The engine suite takes ${total} s of ${MAX_SECONDS}. ${HELP}`)
})

test('the nightly run holds only what the list leaves out', () => {
  const nightly = listed({ FORGE_WEB_ENGINE_NIGHTLY: '1' })
  assert.ok(nightly.length > 0)
  assert.deepEqual(
    nightly.filter((title) => LIST.includes(title)),
    [],
  )
})
