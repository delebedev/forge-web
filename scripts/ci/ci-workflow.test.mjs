import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import YAML from 'yaml'

const workflow = YAML.parse(readFileSync('.github/workflows/web-ci.yml', 'utf8'))

test('curated smoke retains observations after a timeout without changing its workload budget', () => {
  const steps = workflow.jobs['browser-local'].steps
  const run = steps.find((step) => step.name === 'Run Browser Local smoke').run
  assert.match(run, /timeout 4m bun run challenge:browser:check --smoke/)
  // The first pass forces Wasm, the build default: unforced, a failed Wasm start would fall back
  // to CheerpJ and pass.
  assert.equal(
    steps.find((step) => step.name === 'Run Browser Local smoke').env.FORGE_WEB_ENGINE_RUNTIME,
    'wasm',
  )
  // The same smoke runs once more on CheerpJ, the fallback runtime.
  const cheerpj = steps.find((step) => step.name === 'Run Browser Local smoke on CheerpJ')
  assert.equal(cheerpj.env.FORGE_WEB_ENGINE_RUNTIME, 'cheerpj')
  // It runs after a Wasm failure too, and the job has room for both passes.
  assert.equal(cheerpj.if, '${{ !cancelled() }}')
  assert.ok(workflow.jobs['browser-local']['timeout-minutes'] >= 40)
  assert.match(
    cheerpj.run,
    /challenge:saved:check[^;]*; timeout 4m bun run challenge:browser:check --smoke/,
  )
  const upload = steps.find((step) => step.name === 'Upload Browser Local output')
  assert.equal(upload.if, '${{ !cancelled() }}')
  assert.ok(upload.with.path.split('\n').includes('browser-smoke-output/'))
  const driver = readFileSync('scripts/challenges/check-browser-challenges.ts', 'utf8')
  assert.match(driver, /browserSmokeDiagnostics\('browser-smoke-output'\)/)
  assert.match(driver, /toBeVisible\(\{ timeout: 240_000 \}\)/)
})

test('the Server job fails on a GRE descriptor that differs from the pinned Leyline proto', () => {
  const server = workflow.jobs.server
  // Every change that moves `leyline` or edits the descriptor is full scope, which runs this job.
  assert.match(server.if, /needs\.changes\.outputs\.kind == 'full'/)
  assert.ok(server.steps[0].with.submodules)
  const step = server.steps.find(
    (step) => step.name === 'Check the GRE descriptor against the pinned Leyline proto',
  )
  assert.match(step.run, /git -C leyline submodule update --init --depth 1 proto\/upstream\n/)
  assert.match(step.run, /\nbun run gre:proto:check$/)
  assert.ok(
    server.steps.indexOf(step) > server.steps.findIndex((s) => /bun install/.test(s.run ?? '')),
  )
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(pkg.scripts['gre:proto:check'], 'node scripts/build/generate-gre-proto.mjs --check')
})

test('report and gate remain eligible after failure but stop on workflow cancellation', () => {
  assert.equal(workflow.jobs.gate.if, '${{ !cancelled() }}')
  assert.equal(
    workflow.jobs.report.if,
    "${{ !cancelled() && needs.changes.result == 'success' && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) }}",
  )
  for (const job of Object.values(workflow.jobs)) {
    assert.doesNotMatch(job.if ?? '', /always\(/)
  }
  const publish = workflow.jobs.report.steps.find((step) => step.name === 'Publish test results')
  assert.equal(publish.if, "${{ !cancelled() && needs.changes.outputs.run-tests == 'true' }}")
})

test('only bounded build cleanup remains cancellation resistant', () => {
  const resistant = Object.values(workflow.jobs)
    .flatMap((job) => job.steps)
    .filter((step) => /always\(/.test(step.if ?? ''))
  assert.deepEqual(
    resistant.map((step) => step.name),
    ['Stop build JVMs', 'Stop build JVMs'],
  )
  for (const step of resistant) {
    assert.equal(step['timeout-minutes'], 1)
  }
})

test('runtime jobs run three product shards, catalog and six single-worker GRE shards', () => {
  const runtime = workflow.jobs.runtime
  assert.deepEqual(runtime.strategy.matrix.include, [
    ...[1, 2, 3].map((shard) => ({
      lane: `product-${shard}`,
      suite: 'product',
      shard: `${shard}/3`,
    })),
    { lane: 'catalog', suite: 'catalog' },
    ...[1, 2, 3, 4, 5, 6].map((shard) => ({
      lane: `gre-${shard}`,
      suite: 'gre',
      shard: `${shard}/6`,
    })),
  ])
  const verify = runtime.steps.find((step) => step.name === 'Verify tested distributions').run
  for (const variant of ['server', 'frontend', 'browser-17']) {
    assert.match(verify, new RegExp(`verify ${variant}`))
  }
  assert.doesNotMatch(verify, /matrix.lane/)
  const journeys = runtime.steps.find((step) => step.name === 'Run browser journeys')
  assert.deepEqual(journeys.env, {
    SUITE: '${{ matrix.suite }}',
    SHARD: '${{ matrix.shard }}',
    LANE: '${{ matrix.lane }}',
  })
  assert.match(journeys.run, /--fully-parallel "--shard=\$SHARD"/)
  assert.match(journeys.run, /--workers=1/)
  assert.match(journeys.run, /"\$PROOF_BREADTH" "\$BASE_SHA"/)
  assert.doesNotMatch(journeys.run, /ci-partition/)
  assert.equal(new Set(runtime.strategy.matrix.include.map(({ lane }) => lane)).size, 10)
  const upload = runtime.steps.find((step) => step.name === 'Upload Playwright output')
  assert.equal(upload.with.name, 'test-results-runtime-${{ matrix.lane }}')
  const curated = runtime.steps.find((step) => step.name === 'Run curated replay journeys')
  assert.match(curated.run, /--max-failures=2/)
  assert.equal(curated.if, "matrix.lane == 'product-1'")
  // Playwright clears its output directory; the default would delete the shard's results.
  assert.match(curated.run, /--output=test-results\/curated-replays/)
  assert.equal(runtime.strategy['fail-fast'], false)
  assert.ok(workflow.jobs.gate.needs.includes('runtime'))
})

test('runtime dispatch executes every declared lane and rejects unknown or inconsistent entries', () => {
  const runtime = workflow.jobs.runtime
  const command = runtime.steps.find((step) => step.name === 'Run browser journeys').run
  const dir = mkdtempSync(join(tmpdir(), 'ci-dispatch-'))
  try {
    const python = join(dir, 'python3')
    writeFileSync(python, '#!/bin/sh\nprintf "%s\\n" "$@"\n')
    chmodSync(python, 0o755)
    const invoke = ({ lane, suite, shard = '' }) =>
      spawnSync('bash', ['-eo', 'pipefail', '-c', command], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          LANE: lane,
          SUITE: suite,
          SHARD: shard,
          PROOF_BREADTH: 'pr',
          BASE_SHA: 'a'.repeat(40),
        },
      })
    for (const entry of runtime.strategy.matrix.include) {
      const result = invoke(entry)
      assert.equal(result.status, 0, result.stderr)
      assert.match(result.stdout, /--workers=1/)
      assert.match(result.stdout, /--max-failures=2/)
      assert.ok(result.stdout.includes(`--output=test-results/${entry.lane}`))
      if (entry.shard) {
        assert.ok(result.stdout.includes(`--shard=${entry.shard}`))
        assert.match(result.stdout, /--fully-parallel/)
      } else {
        assert.doesNotMatch(result.stdout, /--fully-parallel|--shard/)
      }
    }
    for (const entry of [
      { lane: 'unknown', suite: 'gre' },
      { lane: 'gre-7', suite: 'gre', shard: '7/6' },
      { lane: 'gre-1', suite: 'gre', shard: '2/6' },
      { lane: 'gre-1', suite: 'gre', shard: '1/4' },
      { lane: 'gre-1', suite: 'gre' },
      { lane: 'product', suite: 'product' },
      { lane: 'product-1', suite: 'product', shard: '2/3' },
      { lane: 'product-1', suite: 'catalog', shard: '1/3' },
      { lane: 'catalog', suite: 'catalog', shard: '1/1' },
    ]) {
      const result = invoke(entry)
      assert.notEqual(result.status, 0, JSON.stringify(entry) + result.stdout)
      assert.equal(result.stdout, '')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('untrusted checks use hosted runners with no workflow write permission and always trigger', () => {
  assert.equal(workflow.on.pull_request, null)
  assert.deepEqual(workflow.permissions, { actions: 'read', contents: 'read' })
  for (const [name, job] of Object.entries(workflow.jobs)) {
    const browserJob = ['ui', 'browser-local', 'runtime'].includes(name)
    assert.equal(job['runs-on'], browserJob ? 'ubuntu-24.04' : 'ubuntu-latest')
  }
  assert.match(workflow.jobs.report.if, /head.repo.full_name == github.repository/)
})

test('release workflows stay hosted and omit diagnostic artifact publishing', () => {
  for (const name of ['publish-web', 'release-notes']) {
    const release = YAML.parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'))
    for (const job of Object.values(release.jobs)) {
      assert.equal(job['runs-on'], 'ubuntu-latest')
    }
  }
  const notes = YAML.parse(readFileSync('.github/workflows/release-notes.yml', 'utf8'))
  assert.ok(notes.jobs.notes.steps.every((step) => step.uses !== 'actions/upload-artifact@v4'))
})

test('browser jobs install Playwright browsers through the cached, bounded action', () => {
  const action = YAML.parse(readFileSync('.github/actions/playwright-browsers/action.yml', 'utf8'))
  const steps = action.runs.steps
  const cache = steps.find((step) => step.uses === 'actions/cache@v4')
  assert.equal(cache.with.path, '~/.cache/ms-playwright')
  assert.match(cache.with.key, /steps\.version\.outputs\.version/)
  const deps = steps.find((step) => step.name === 'Install OS dependencies')
  assert.equal(deps.if, undefined)
  const download = steps.find((step) => step.name === 'Download browsers')
  assert.equal(download.if, "steps.cache.outputs.cache-hit != 'true'")
  assert.match(download.run, /for attempt in 1 2/)
  assert.match(
    download.run,
    /timeout --kill-after=30s 8m bun x --bun playwright install \$BROWSERS/,
  )
  for (const name of ['web-ci']) {
    const jobs = YAML.parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8')).jobs
    for (const job of Object.values(jobs)) {
      for (const step of job.steps) {
        assert.doesNotMatch(
          step.run ?? '',
          /playwright install(?!.* chrome$)/,
          `${name}: ${step.name ?? step.run}`,
        )
      }
    }
  }
  const installs = Object.values(workflow.jobs).filter((job) =>
    job.steps.some((step) => step.uses === './.github/actions/playwright-browsers'),
  )
  assert.equal(installs.length, 3)
})

test('runtime lanes start from the built artifact while JVM checks run beside them', () => {
  const build = workflow.jobs['browser-runtime'].steps.find(
    (step) => step.name === 'Build browser runtime',
  ).run
  assert.doesNotMatch(build, /gradlew[^&]* check /)
  assert.match(build, /browserDistribution catalogIndex cardIndex wasmModule /)
  // A release without `runtimes.wasm` fails the build.
  assert.match(build, /build-browser-release\.mjs --require-wasm/)
  // The published release (publish-web.yml runs `release:build`) compiles and requires it too.
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.match(scripts['release:build'], /^bun run browser:assets && bun run engine:wasm && /)
  assert.match(scripts['release:build'], /build-browser-release\.mjs --require-wasm/)
  assert.match(scripts['engine:wasm'], /gradlew -p browser-engine wasmModule /)
  const checks = workflow.jobs['browser-runtime-test']
  const run = checks.steps.find((step) => step.name === 'Check browser runtime').run
  assert.match(run, /gradlew -p browser-engine check /)
  // Browser tests use the shipped distribution's pruned classpath.
  assert.match(run, /-PbrowserPrune=true/)
  assert.match(build, /-PbrowserPrune=true/)
  assert.ok(!workflow.jobs.runtime.needs.includes('browser-runtime-test'))
  assert.ok(workflow.jobs.gate.needs.includes('browser-runtime-test'))
  assert.ok(workflow.jobs.report.needs.includes('browser-runtime-test'))
  for (const job of ['browser-runtime', 'browser-runtime-test']) {
    const gradle = workflow.jobs[job].steps.find(
      (step) => step.uses === 'gradle/actions/setup-gradle@v4',
    )
    assert.equal(gradle.with['cache-read-only'], "${{ github.ref != 'refs/heads/main' }}")
  }
})

test('the Wasm parity gate runs beside the runtime lanes and gates the run', () => {
  const steps = workflow.jobs['browser-runtime-test'].steps
  const gate = steps.findIndex((step) => step.name === 'Wasm parity gate')
  // The gate reads the indexed catalog, as the release does.
  assert.match(steps[gate].run, /gradlew -p browser-engine catalogIndex wasmParity /)
  assert.match(steps[gate].run, /-PbrowserPrune=true/)
  // The module needs a Node that validates WasmGC with exnref, on the PATH before the first Gradle daemon starts.
  const nodes = steps.filter((step) => step.uses === 'actions/setup-node@v4')
  assert.deepEqual(
    nodes.map((step) => step.with['node-version']),
    [26],
  )
  assert.ok(steps.indexOf(nodes[0]) < steps.findIndex((step) => /gradlew/.test(step.run ?? '')))
  // Browser Local never waits for the gate either (the runtime lanes and the CI gate are checked above).
  assert.ok(!workflow.jobs['browser-local'].needs.includes('browser-runtime-test'))
})

test('dispatched Web CI on the Leyline pin branch reports its gate as a commit status', () => {
  const gate = workflow.jobs.gate
  assert.equal(gate.permissions.statuses, 'write')
  const report = gate.steps.find(
    (step) => step.name === 'Report the gate to the Leyline pin pull request',
  )
  assert.equal(
    report.if,
    "${{ !cancelled() && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/automation/leyline-pin' }}",
  )
  assert.equal(
    report.env.STATE,
    "${{ steps.verify.outcome == 'success' && 'success' || 'failure' }}",
  )
  assert.match(report.run, /context='CI gate'/)
  const verify = gate.steps.findIndex((step) => step.id === 'verify')
  assert.ok(verify >= 0 && verify < gate.steps.indexOf(report))
})

test('dispatched Web CI on the Leyline pin branch starts the pin workflow after its report', () => {
  assert.equal(workflow.jobs.gate.permissions.actions, 'read')
  const report = workflow.jobs.gate.steps.find(
    (step) => step.name === 'Report the gate to the Leyline pin pull request',
  )
  const chain = workflow.jobs['pin-chain']
  assert.deepEqual(chain.needs, ['gate', 'report'])
  assert.equal(chain.if, report.if)
  assert.deepEqual(chain.permissions, { actions: 'write' })
  // A failed dispatch must keep the run successful so main can reuse its proof.
  assert.deepEqual(
    chain.steps.map((step) => step['continue-on-error']),
    [true],
  )
  assert.match(chain.steps[0].run, /^gh workflow run leyline-pin\.yml .*--ref main$/)
  const pin = YAML.parse(readFileSync('.github/workflows/leyline-pin.yml', 'utf8'))
  assert.ok(pin.on.schedule.length)
  assert.equal(pin.on.workflow_dispatch, null)
})

test('runtime journey lanes force Wasm, so a silent fallback to CheerpJ fails them', () => {
  assert.equal(workflow.jobs.runtime.env.FORGE_WEB_ENGINE_RUNTIME, 'wasm')
  // The suites those lanes run pass the variable to Playwright and apply it to every page.
  const env = readFileSync('scripts/lib/playwright-env.ts', 'utf8')
  assert.match(env, /FORGE_WEB_ENGINE_RUNTIME: process\.env\['FORGE_WEB_ENGINE_RUNTIME'\]/)
  const config = readFileSync('playwright.config.ts', 'utf8')
  assert.match(config, /const runtime = journeyEngineRuntime\(\)/)
  assert.match(readFileSync('e2e/support/gre-test.ts', 'utf8'), /journeyEngineRuntime\(\)/)
})

test('a published release builds with the Wasm share from the repository variable, 30 by default', () => {
  const publish = YAML.parse(readFileSync('.github/workflows/publish-web.yml', 'utf8')).jobs.publish
  assert.equal(publish.env.VITE_ENGINE_WASM_SHARE, "${{ vars.FORGE_WEB_WASM_SHARE || '30' }}")
  const names = publish.steps.map((step) => step.name)
  const check = publish.steps.find((step) => step.name === 'Check Wasm share')
  assert.ok(names.indexOf('Check Wasm share') < names.indexOf('Build production web'))
  assert.match(check.run, /GITHUB_STEP_SUMMARY/)
  const dir = mkdtempSync(join(tmpdir(), 'wasm-share-'))
  try {
    const summary = join(dir, 'summary.md')
    const run = (share) =>
      spawnSync('bash', ['-c', check.run], {
        env: { ...process.env, VITE_ENGINE_WASM_SHARE: share, GITHUB_STEP_SUMMARY: summary },
      }).status
    for (const share of ['0', '10', '30', '100']) {
      assert.equal(run(share), 0, share)
    }
    for (const share of ['', '101', '-1', '30%', '030', 'all', '3 0']) {
      assert.notEqual(run(share), 0, share)
    }
    assert.match(readFileSync(summary, 'utf8'), /Wasm share: 30% of desktop browsers/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  // The deployment receipt names the share the release was built with.
  const record = publish.steps.find((step) => step.name === 'Record deployed revisions')
  assert.match(record.run, /wasm_share=int\(os\.environ\['VITE_ENGINE_WASM_SHARE'\]\)/)
})
