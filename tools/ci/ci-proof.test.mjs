import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { assertGate, findPrRun, mainPassed, reusableProof, waitForMainCi } from './ci-proof.mjs'
import { startRelease } from './start-release.mjs'

const sha = 'a'.repeat(40)
const tree = 'b'.repeat(40)
const context = { repo: { owner: 'owner', repo: 'web' }, sha, ref: 'refs/heads/main' }
const proof = { schema: 3, breadth: 'full', sha, tree, scope: 'full', runId: 42 }

test('squash preserves reusable trees, changed files and runtime pins do not', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-proof-'))
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'CI Test',
    GIT_AUTHOR_EMAIL: 'ci@example.test',
    GIT_COMMITTER_NAME: 'CI Test',
    GIT_COMMITTER_EMAIL: 'ci@example.test',
  }
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  try {
    git('init', '-q', '-b', 'main')
    writeFileSync(join(cwd, 'app.ts'), 'base')
    git('add', '.')
    git('commit', '-qm', 'base')
    git('checkout', '-qb', 'feature')
    writeFileSync(join(cwd, 'app.ts'), 'first')
    git('commit', '-qam', 'first change')
    writeFileSync(join(cwd, 'app.ts'), 'app')
    git('commit', '-qam', 'second change')
    git('checkout', '-qb', 'tested', 'main')
    git('merge', '--no-ff', 'feature', '-m', 'Tested PR merge')
    const pr = git('rev-parse', 'HEAD')
    const testedTree = git('rev-parse', 'HEAD^{tree}')
    git('checkout', '-q', 'main')
    git('merge', '--squash', 'feature')
    git('commit', '-qm', 'Squash')
    const squash = git('rev-parse', 'HEAD')
    assert.notEqual(pr, squash)
    const receipt = { ...proof, sha: pr, tree: testedTree }
    assert.ok(reusableProof(receipt, git('rev-parse', `${squash}^{tree}`), 42))
    writeFileSync(join(cwd, 'app.ts'), 'changed base or PR')
    git('add', '.')
    assert.equal(reusableProof(receipt, git('write-tree'), 42), false)
    writeFileSync(join(cwd, 'app.ts'), 'app')
    git('add', '.')
    git('update-index', '--add', '--cacheinfo', `160000,${pr},leyline`)
    assert.equal(reusableProof(receipt, git('write-tree'), 42), false)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('partial, stale, missing and foreign receipts cannot authorize reuse', () => {
  assert.ok(reusableProof(proof, tree, '42'))
  for (const invalid of [
    null,
    {},
    { ...proof, scope: 'web' },
    { ...proof, scope: 'docs' },
    { ...proof, breadth: 'pr' },
    { ...proof, breadth: undefined },
    { ...proof, schema: 2 },
    { ...proof, schema: 0 },
    { ...proof, schema: 1 },
    { ...proof, runId: 43 },
    { ...proof, tree: sha },
    { ...proof, sha: 'invalid' },
  ]) {
    assert.equal(reusableProof(invalid, tree, 42), false)
  }
})

test('gate rejects failures and unintended skips in required jobs', () => {
  const needs = Object.fromEntries(
    [
      'changes',
      'ui',
      'frontend',
      'storybook',
      'server',
      'browser-runtime',
      'browser-runtime-test',
      'wasm-parity',
      'engine-messages',
      'runtime',
    ].map((job) => [job, { result: 'success' }]),
  )
  assertGate(needs, false, 'full', 'full')
  assertGate(needs, false, 'full', 'pr')
  assert.throws(() => assertGate(needs, false, 'full', undefined), /Invalid proof/)
  assert.throws(() => assertGate(needs, true, 'full', 'pr'), /Invalid proof/)
  assert.throws(() => assertGate(needs, false, 'unknown', 'full'), /Unknown CI scope/)
  for (const job of Object.keys(needs)) {
    for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
      if (result !== needs[job].result) {
        assert.throws(() => assertGate({ ...needs, [job]: { result } }, false, 'full', 'full'))
      }
    }
  }
  const reused = Object.fromEntries(
    Object.keys(needs).map((job) => [job, { result: job === 'changes' ? 'success' : 'skipped' }]),
  )
  assertGate(reused, true, 'full', 'full')
  assert.throws(() => assertGate(reused, false, 'full', 'full'))
  assert.throws(() => assertGate(reused, false, 'web', 'full'))
  assertGate(reused, false, 'docs', 'full')
  assert.throws(() =>
    assertGate({ ...reused, changes: { result: 'failure' } }, false, 'docs', 'full'),
  )
  assertGate(
    {
      ...reused,
      ui: { result: 'success' },
      frontend: { result: 'success' },
      storybook: { result: 'success' },
    },
    false,
    'web',
    'pr',
  )
})

test('reuse lookup accepts only successful runs of the merged internal PR head', async () => {
  const pull = {
    merged_at: 'today',
    merge_commit_sha: sha,
    base: { ref: 'main' },
    head: { sha: tree, repo: { full_name: 'owner/web' } },
  }
  let queries = 0
  const github = {
    rest: {
      repos: {
        listPullRequestsAssociatedWithCommit: async () => ({
          data: [
            { ...pull, merged_at: null },
            { ...pull, merge_commit_sha: tree },
            { ...pull, head: { ...pull.head, repo: { full_name: 'fork/web' } } },
            pull,
          ],
        }),
      },
      actions: {
        listWorkflowRunArtifacts: async () => ({ data: { total_count: 1 } }),
        listWorkflowRuns: async (query) => {
          queries++
          assert.equal(query.head_sha, tree)
          assert.equal(query.workflow_id, 'web-ci.yml')
          return {
            data: {
              workflow_runs: [
                {
                  id: 1,
                  head_sha: tree,
                  event: 'pull_request',
                  status: 'completed',
                  conclusion: 'failure',
                },
                {
                  id: 2,
                  head_sha: tree,
                  event: 'pull_request',
                  status: 'completed',
                  conclusion: 'success',
                },
              ],
            },
          }
        },
      },
    },
  }
  assert.equal(await findPrRun(github, context), 2)
  assert.equal(queries, 1)
})

test('reuse lookup accepts a dispatched run of the merged PR head but not a push run', async () => {
  for (const [event, expected] of [
    ['workflow_dispatch', 7],
    ['push', null],
  ]) {
    const { github } = stackLookup()
    github.rest.repos.listPullRequestsAssociatedWithCommit = async () => ({
      data: [
        {
          merged_at: 'today',
          merge_commit_sha: sha,
          base: { ref: 'main' },
          head: { sha: tree, repo: { full_name: 'owner/web' } },
        },
      ],
    })
    github.rest.actions.listWorkflowRuns = async () => ({
      data: {
        workflow_runs: [
          { id: 7, head_sha: tree, event, status: 'completed', conclusion: 'success' },
        ],
      },
    })
    assert.equal(await findPrRun(github, context), expected)
  }
})

test('reuse lookup passes over a successful run without a proof', async () => {
  const { github } = stackLookup()
  const runs = [9, 8, 7].map((id) => ({
    id,
    head_sha: 'c'.repeat(40),
    event: 'pull_request',
    status: 'completed',
    conclusion: id === 8 ? 'failure' : 'success',
  }))
  github.rest.actions.listWorkflowRuns = async () => ({ data: { workflow_runs: runs } })
  const asked = []
  github.rest.actions.listWorkflowRunArtifacts = async (query) => {
    asked.push(query.run_id)
    assert.equal(query.name, 'ci-proof')
    return { data: { total_count: query.run_id === 7 ? 1 : 0 } }
  }
  assert.equal(await findPrRun(github, context), 7)
  assert.deepEqual(asked, [9, 7])
  runs.pop()
  assert.equal(await findPrRun(github, context), null)
})

function stackLookup(overrides = {}) {
  const bottom = {
    number: 314,
    merged_at: 'today',
    merge_commit_sha: sha,
    base: { ref: 'main' },
    head: { sha: tree, repo: { full_name: 'owner/web' } },
    stack: { number: 316, base: { ref: 'main' }, size: 2, position: 1 },
  }
  const tip = {
    ...bottom,
    number: 315,
    base: { ref: 'feature-base' },
    head: { ...bottom.head, sha: 'c'.repeat(40) },
    stack: { ...bottom.stack, position: 2 },
    ...overrides.tip,
  }
  const stack = {
    number: 316,
    open: false,
    base: { ref: 'main' },
    pull_requests: [
      { number: 314, merged_at: 'today' },
      { number: 315, merged_at: 'today' },
    ],
    ...overrides.stack,
  }
  const queriedHeads = []
  const github = {
    request: async (route, query) => {
      assert.equal(route, 'GET /repos/{owner}/{repo}/stacks/{number}')
      assert.deepEqual(query, { owner: 'owner', repo: 'web', number: 316 })
      if (overrides.error) {
        throw new Error('Stack lookup unavailable')
      }
      return { data: stack }
    },
    rest: {
      repos: { listPullRequestsAssociatedWithCommit: async () => ({ data: [bottom] }) },
      pulls: {
        get: async (query) => {
          assert.equal(query.pull_number, 315)
          return { data: tip }
        },
      },
      actions: {
        listWorkflowRunArtifacts: async () => ({ data: { total_count: 1 } }),
        listWorkflowRuns: async (query) => {
          queriedHeads.push(query.head_sha)
          return {
            data: {
              workflow_runs: [
                {
                  id: query.head_sha === tree ? 3140 : 3150,
                  head_sha: query.head_sha,
                  event: 'pull_request',
                  status: 'completed',
                  conclusion: 'success',
                },
              ],
            },
          }
        },
      },
    },
  }
  return { github, queriedHeads }
}

function unfinishedRunLookup(states) {
  const { github } = stackLookup()
  let queries = 0
  const delays = []
  github.rest.actions.listWorkflowRuns = async () => {
    const state = states[Math.min(queries++, states.length - 1)]
    if (state instanceof Error) {
      throw state
    }
    return {
      data: {
        workflow_runs: state.map((run) => ({
          id: 3150,
          head_sha: 'c'.repeat(40),
          event: 'pull_request',
          ...run,
        })),
      },
    }
  }
  return {
    github,
    delays,
    queries: () => queries,
    sleep: async (delay) => {
      delays.push(delay)
    },
  }
}

test('reuse waits for an exact unfinished PR run to finish successfully', async () => {
  const lookup = unfinishedRunLookup([
    [{ status: 'queued', conclusion: null }],
    [{ status: 'in_progress', conclusion: null }],
    [{ status: 'completed', conclusion: 'success' }],
  ])
  assert.equal(await findPrRun(lookup.github, context, lookup.sleep), 3150)
  assert.deepEqual(lookup.delays, [5000, 5000])
  assert.equal(lookup.queries(), 3)
})

test('unfinished PR proof lookup falls back after two minutes', async () => {
  const lookup = unfinishedRunLookup([[{ status: 'in_progress', conclusion: null }]])
  assert.equal(await findPrRun(lookup.github, context, lookup.sleep), null)
  assert.equal(lookup.queries(), 25)
  assert.deepEqual(lookup.delays, Array(24).fill(5000))
})

test('unsuccessful terminal PR runs cannot authorize reuse or keep waiting', async () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
    const lookup = unfinishedRunLookup([
      [{ status: 'in_progress', conclusion: null }],
      [{ status: 'completed', conclusion }],
    ])
    assert.equal(await findPrRun(lookup.github, context, lookup.sleep), null)
    assert.equal(lookup.queries(), 2)
    assert.deepEqual(lookup.delays, [5000])
  }
})

test('missing or unrelated unfinished runs do not delay full CI fallback', async () => {
  for (const runs of [
    [],
    [{ status: 'in_progress', head_sha: tree }],
    [{ status: 'in_progress', event: 'push' }],
    [{ status: 'in_progress', conclusion: 'success' }],
  ]) {
    const lookup = unfinishedRunLookup([runs])
    assert.equal(await findPrRun(lookup.github, context, lookup.sleep), null)
    assert.equal(lookup.queries(), 1)
    assert.deepEqual(lookup.delays, [])
  }
})

test('run lookup errors cannot authorize proof after waiting', async () => {
  const lookup = unfinishedRunLookup([
    [{ status: 'in_progress', conclusion: null }],
    new Error('Run lookup unavailable'),
  ])
  await assert.rejects(findPrRun(lookup.github, context, lookup.sleep), /Run lookup unavailable/)
  assert.deepEqual(lookup.delays, [5000])
})

test('merged native stack prefers its validated tip before querying runs', async () => {
  const { github, queriedHeads } = stackLookup()
  assert.equal(await findPrRun(github, context), 3150)
  assert.deepEqual(queriedHeads, ['c'.repeat(40)])
  // A successful lookup is only a candidate. Its artifact must still prove the main tree.
  assert.equal(reusableProof({ ...proof, runId: 3150, tree: sha }, tree, 3150), false)
  assert.equal(reusableProof({ ...proof, runId: 3150, breadth: 'pr' }, tree, 3150), false)
})

test('invalid stack or tip cannot select the tip run', async () => {
  for (const overrides of [
    { stack: { open: true } },
    { stack: { number: 317 } },
    { stack: { base: { ref: 'release' } } },
    { stack: { pull_requests: [] } },
    { stack: { pull_requests: [{ number: 313, merged_at: 'today' }, { number: 315 }] } },
    { tip: { number: 999 } },
    { tip: { merged_at: null } },
    { tip: { merge_commit_sha: tree } },
    { tip: { head: { sha: tree, repo: { full_name: 'fork/web' } } } },
    { tip: { stack: { number: 317, base: { ref: 'main' }, position: 2, size: 2 } } },
    { tip: { stack: { number: 316, base: { ref: 'release' }, position: 2, size: 2 } } },
    { tip: { stack: { number: 316, base: { ref: 'main' }, position: 1, size: 2 } } },
    { tip: { stack: { number: 316, base: { ref: 'main' }, position: 2, size: 3 } } },
  ]) {
    const { github, queriedHeads } = stackLookup(overrides)
    assert.equal(await findPrRun(github, context), 3140)
    assert.deepEqual(queriedHeads, [tree])
  }
})

test('stack API errors cannot authorize any proof', async () => {
  const { github, queriedHeads } = stackLookup({ error: true })
  await assert.rejects(findPrRun(github, context), /Stack lookup unavailable/)
  assert.deepEqual(queriedHeads, [])
})

test('deploy waits for the exact main SHA and requires the aggregate gate', async () => {
  const run = {
    id: 42,
    head_sha: sha,
    head_branch: 'main',
    event: 'push',
    status: 'completed',
    conclusion: 'success',
  }
  let runs = [
    { ...run, head_sha: tree },
    { ...run, event: 'pull_request' },
  ]
  let jobs = [{ name: 'CI gate', conclusion: 'success' }]
  const github = {
    rest: {
      actions: {
        listWorkflowRuns: async () => ({ data: { workflow_runs: runs } }),
        listJobsForWorkflowRun: () => {},
      },
    },
    paginate: async () => jobs,
  }
  const core = { info: () => {} }
  let waits = 0
  assert.equal(
    await waitForMainCi(github, context, core, async () => {
      waits++
      runs = [run]
    }),
    42,
  )
  assert.equal(waits, 1)
  for (const conclusion of ['failure', 'cancelled', 'skipped']) {
    runs = [{ ...run, conclusion }]
    await assert.rejects(waitForMainCi(github, context, core), /ended with/)
  }
  runs = [run, { ...run, id: 43, conclusion: 'failure' }]
  await assert.rejects(waitForMainCi(github, context, core), /ended with failure/)
  runs = [run]
  jobs = [{ name: 'CI gate', conclusion: 'skipped' }]
  await assert.rejects(waitForMainCi(github, context, core), /no successful CI gate/)
  runs = []
  await assert.rejects(
    waitForMainCi(github, context, core, async () => {}),
    /within 45 minutes/,
  )
  await assert.rejects(
    waitForMainCi(github, { ...context, ref: 'refs/heads/topic' }, core),
    /requires main/,
  )
})

/** What a self-started run decides, given the site's commit, publication runs and main's CI. */
async function decide({
  mode = 'on',
  live = 'c'.repeat(7),
  runs = [],
  ci = 'success',
  checkout,
} = {}) {
  const said = []
  const outputs = {}
  const core = {
    info: () => {},
    setOutput: (name, value) => (outputs[name] = value),
    summary: { addRaw: (text) => (said.push(text), { write: async () => {} }) },
  }
  const github = {
    rest: {
      actions: {
        listWorkflowRuns: async ({ workflow_id, status, event, branch }) => {
          if (workflow_id === 'publish-web.yml') {
            assert.equal(branch, 'main')
            const found = runs.filter(
              (run) => run.conclusion === status && (!event || run.event === event),
            )
            return { data: { workflow_runs: found } }
          }
          const run = { id: 42, head_sha: sha, head_branch: 'main', event: 'push' }
          return { data: { workflow_runs: [{ ...run, status: 'completed', conclusion: ci }] } }
        },
        listJobsForWorkflowRun: () => {},
      },
    },
    paginate: async () => [{ name: 'CI gate', conclusion: 'success' }],
  }
  const load = async () => ({ json: async () => ({ revision: live }) })
  await startRelease(github, context, core, mode, load, async () => {}, checkout)
  return outputs.mode ?? said.join()
}

test('a release starts by itself only when switched on, new and tested', async () => {
  assert.equal(await decide(), 'on')
  assert.equal(await decide({ mode: 'dry' }), 'dry')
  for (const mode of ['', 'off', 'ON', 'true']) {
    assert.match(await decide({ mode }), /switched off/)
  }
  assert.match(await decide({ live: sha.slice(0, 7) }), /players already have aaaaaaa/)
  await assert.rejects(decide({ live: '' }), /does not name its commit/)
  // Red main tests end the run without a failure.
  assert.match(await decide({ ci: 'failure' }), /Main CI 42 ended with failure/)
  assert.match(await decide({ ci: 'cancelled' }), /Main CI 42 ended with cancelled/)
})

test('docs alone start no release, and docs on top of code that still waits do', async () => {
  const checkout = mkdtempSync(join(tmpdir(), 'start-release-'))
  const git = (...args) =>
    execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim()
  const commit = (path) => {
    writeFileSync(join(checkout, path), `${path} ${Math.random()}`)
    git('add', '.')
    git('-c', 'user.name=CI', '-c', 'user.email=ci@example.test', 'commit', '-qm', path)
    return git('rev-parse', '--short=7', 'HEAD')
  }
  try {
    git('init', '-q', '-b', 'main')
    mkdirSync(join(checkout, 'docs'))
    const before = commit('app.ts')
    const code = commit('app.ts')
    commit('docs/ci.md')
    commit('README.md')
    assert.equal(
      await decide({ live: code, checkout }),
      `Not started: only docs changed since ${code}`,
    )
    assert.equal(await decide({ live: before, checkout }), 'on')
    // A live commit this checkout does not know.
    assert.equal(await decide({ checkout }), 'on')
  } finally {
    rmSync(checkout, { recursive: true, force: true })
  }
})

test('after a red release only a later green one by hand lets releases start again', async () => {
  const run = (conclusion, event, minute) => ({
    conclusion,
    event,
    html_url: `run ${minute}`,
    updated_at: `2026-12-29T18:${minute}:00Z`,
  })
  const red = run('failure', 'workflow_run', 10)
  assert.match(await decide({ runs: [red] }), /run 10 failed/)
  assert.match(await decide({ runs: [run('timed_out', 'workflow_dispatch', 10)] }), /run 10 failed/)
  assert.match(await decide({ runs: [run('success', 'schedule', 20), red] }), /run 10 failed/)
  assert.match(await decide({ runs: [run('success', 'workflow_dispatch', 9), red] }), /run 10/)
  assert.equal(await decide({ runs: [run('success', 'workflow_dispatch', 20), red] }), 'on')
  // Replaced while it waited, or stopped by a person: not a red release.
  assert.equal(await decide({ runs: [run('cancelled', 'schedule', 20)] }), 'on')
})

test('main counts as passed only when its newest run at that commit ended green, gate included', async () => {
  const green = {
    id: 5,
    head_sha: sha,
    head_branch: 'main',
    event: 'push',
    status: 'completed',
    conclusion: 'success',
  }
  const passed = (runs, gate = 'success') =>
    mainPassed(
      {
        rest: { actions: { listWorkflowRuns: async () => ({ data: { workflow_runs: runs } }) } },
        paginate: async () => [{ name: 'CI gate', conclusion: gate }],
      },
      context.repo,
      sha,
    )
  assert.equal(await passed([green]), true)
  assert.equal(await passed([green], 'failure'), false)
  for (const state of [
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
    { conclusion: 'timed_out' },
    { status: 'queued', conclusion: null },
    { status: 'in_progress', conclusion: null },
  ]) {
    assert.equal(await passed([{ ...green, ...state }]), false, JSON.stringify(state))
    // An older green run does not cover for the newest one.
    assert.equal(await passed([green, { ...green, id: 6, ...state }]), false)
  }
  for (const other of [{ head_sha: tree }, { head_branch: 'topic' }, { event: 'pull_request' }]) {
    assert.equal(await passed([{ ...green, ...other }]), false, JSON.stringify(other))
  }
  assert.equal(await passed([]), false)
})
