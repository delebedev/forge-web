import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import YAML from 'yaml'
import { CACHED_PATHS, GAMES_VERDICT, MANIFEST, VERDICT } from './engine-cache.mjs'

const workflow = YAML.parse(readFileSync('.github/workflows/web-ci.yml', 'utf8'))
const engineCache = YAML.parse(readFileSync('.github/actions/engine-cache/action.yml', 'utf8')).runs
  .steps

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
  assert.equal(pkg.scripts['gre:proto:check'], 'node client/tools/generate-gre-proto.mjs --check')
})

test('report and gate remain eligible after failure but stop on workflow cancellation', () => {
  assert.equal(workflow.jobs.gate.if, "${{ !cancelled() && needs.changes.result != 'skipped' }}")
  assert.equal(
    workflow.jobs.report.if,
    "${{ !cancelled() && needs.changes.result == 'success' && needs.changes.outputs.kind != 'docs' && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) }}",
  )
  for (const job of Object.values(workflow.jobs)) {
    assert.doesNotMatch(job.if ?? '', /always\(/)
  }
  const publish = workflow.jobs.report.steps.find((step) => step.name === 'Publish test results')
  assert.equal(publish.if, "${{ !cancelled() && needs.changes.outputs.run-tests == 'true' }}")
})

test('main takes the docs scope only after a green parent; a dispatch is always full', () => {
  const step = workflow.jobs.changes.steps.find((step) => step.id === 'scope')
  assert.equal(step.env.PARENT_PASSED, '${{ steps.parent.outputs.passed }}')
  const directory = mkdtempSync(join(tmpdir(), 'ci-kind-'))
  try {
    const output = join(directory, 'output')
    const classifier = join(directory, 'python3')
    const kind = (event, passed, paths) => {
      writeFileSync(output, '')
      writeFileSync(classifier, `#!/bin/sh\necho ${paths}\n`)
      chmodSync(classifier, 0o755)
      const result = spawnSync('bash', ['-e', '-c', step.run], {
        env: {
          PATH: `${directory}:${process.env.PATH}`,
          GITHUB_EVENT_NAME: event,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: '/dev/null',
          PARENT_PASSED: passed,
          BASE_SHA: 'base',
        },
      })
      assert.equal(result.status, 0)
      return readFileSync(output, 'utf8').trim()
    }
    for (const paths of ['docs', 'web', 'full']) {
      assert.equal(kind('pull_request', '', paths), `kind=${paths}`)
      assert.equal(kind('workflow_dispatch', '', paths), 'kind=full')
      assert.equal(kind('push', 'true', paths), paths === 'docs' ? 'kind=docs' : 'kind=full')
      // Empty when the lookup itself failed.
      for (const passed of ['false', '']) {
        assert.equal(kind('push', passed, paths), 'kind=full')
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('only bounded build cleanup remains cancellation resistant', () => {
  const resistant = Object.values(workflow.jobs)
    .flatMap((job) => job.steps)
    .filter((step) => /always\(/.test(step.if ?? ''))
  assert.deepEqual(
    resistant.map((step) => step.name),
    ['Stop build JVMs', 'Stop build JVMs', 'Stop build JVMs'],
  )
  for (const step of resistant) {
    assert.equal(step['timeout-minutes'], 1)
  }
})

test('runtime waits for the SEO-tested build, not UI validation; both gate the run', () => {
  const { frontend, ui, runtime, gate, report } = workflow.jobs
  assert.deepEqual(runtime.needs, ['changes', 'frontend', 'server', 'browser-runtime'])
  assert.equal(frontend.needs, 'changes')
  assert.equal(frontend.if, ui.if)
  for (const job of ['frontend', 'ui']) {
    assert.ok(gate.needs.includes(job))
    assert.ok(report.needs.includes(job))
  }
  const commands = frontend.steps.map((step) => step.run ?? step.with?.name).join('\n')
  assert.match(
    commands,
    /bun run build:ci.*bun run seo:check.*seal frontend dist.*tar -czf frontend.tgz dist.*frontend-dist/s,
  )
  assert.equal(
    Object.values(workflow.jobs)
      .flatMap((job) => job.steps)
      .filter((step) => step.run?.includes('bun run build:ci')).length,
    1,
  )
})

test('runtime runs the two reviewed suites once each on the verified distributions', () => {
  const runtime = workflow.jobs.runtime
  assert.deepEqual(runtime.strategy.matrix, { lane: ['product', 'engine'] })
  assert.equal(workflow.jobs['browser-local'], undefined)
  const verify = runtime.steps.find((step) => step.name === 'Verify tested distributions').run
  for (const variant of ['server', 'frontend', 'browser']) {
    assert.match(verify, new RegExp(`verify ${variant}`))
  }
  assert.doesNotMatch(verify, /matrix.lane/)
  const journeys = runtime.steps.find((step) => step.name === 'Run browser journeys')
  assert.equal(journeys.env.LANE, '${{ matrix.lane }}')
  assert.match(journeys.run, /bun run e2e "\$LANE" --workers=1 --output="test-results\/\$LANE"$/)
  assert.equal(runtime.env.FORGE_WEB_ENGINE_BROWSER, 'chromium')
  assert.ok(!runtime.steps.some((step) => /curated-replays/.test(step.run ?? '')))
  const upload = runtime.steps.find((step) => step.name === 'Upload Playwright output')
  assert.equal(upload.with.name, 'test-results-runtime-${{ matrix.lane }}')
  assert.equal(runtime.strategy['fail-fast'], false)
  assert.ok(workflow.jobs.gate.needs.includes('runtime'))
  assert.equal(workflow.jobs.engine, undefined)
})

test('untrusted checks use hosted runners with no workflow write permission and always trigger', () => {
  assert.deepEqual(workflow.on.pull_request.types, ['opened', 'synchronize', 'reopened'])
  assert.deepEqual(workflow.permissions, { actions: 'read', contents: 'read' })
  for (const [name, job] of Object.entries(workflow.jobs)) {
    const browserJob = ['ui', 'frontend', 'storybook', 'runtime'].includes(name)
    assert.equal(job['runs-on'], browserJob ? 'ubuntu-24.04' : 'ubuntu-latest')
  }
  assert.match(workflow.jobs.report.if, /head.repo.full_name == github.repository/)
})

test('release workflows stay hosted and omit diagnostic artifact publishing', () => {
  for (const name of ['publish-web', 'release-notes']) {
    const release = YAML.parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'))
    for (const [id, job] of Object.entries(release.jobs)) {
      // The job that publishes also plays in a browser.
      assert.equal(job['runs-on'], id === 'publish' ? 'ubuntu-24.04' : 'ubuntu-latest')
    }
  }
  const notes = YAML.parse(readFileSync('.github/workflows/release-notes.yml', 'utf8'))
  assert.ok(notes.jobs.notes.steps.every((step) => step.uses !== 'actions/upload-artifact@v4'))
})

test('publication plays on the release and records only one that stayed', () => {
  const publish = YAML.parse(readFileSync('.github/workflows/publish-web.yml', 'utf8'))
  assert.deepEqual(publish.jobs.publish.needs, ['start', 'build'])
  const { steps } = publish.jobs.publish
  const release = steps.findIndex((step) => /bun tools\/release\/publish\.ts /.test(step.run ?? ''))
  const browser = steps.findIndex((step) => step.uses === './.github/actions/playwright-browsers')
  assert.ok(browser !== -1 && browser < release)
  // Main's tests run beside the build; the last step before anything is sent waits for them.
  assert.match(steps[release - 1].with.script, /await waitForMainCi\(github, context, core\)/)
  const record = steps[release + 1]
  assert.equal(record.with.name, 'deployed-release')
  // publish.ts writes the record only for a release that stayed. One that waited is green without it.
  assert.equal(record.if, "steps.release.outputs.stayed == 'true'")
  assert.equal(steps[release].id, 'release')
  assert.match(
    steps[release].run,
    /\nif test -f "\$RUNNER_TEMP\/deployment\.json"; then echo 'stayed=true' >> "\$GITHUB_OUTPUT"; fi\n$/,
  )
  // Errors and the report use one name, and nothing is reported before the release stayed.
  const report = steps.findIndex((step) => /releases new "\$VERSION"/.test(step.run ?? ''))
  assert.ok(report > release)
  assert.equal(steps[report].if, record.if)
  assert.equal(steps[report]['continue-on-error'], true)
  assert.equal(steps[report].env.VERSION, '${{ needs.build.outputs.version }}')
  const { build } = publish.jobs
  assert.equal(build.outputs.version, '${{ steps.version.outputs.name }}')
  const web = build.steps.find((step) => step.name === 'Build production web')
  assert.equal(web.env.VITE_SENTRY_RELEASE, build.outputs.version)
  assert.ok(build.steps.every((step) => !/releases new|--release/.test(step.run ?? '')))
  const smoke = YAML.parse(readFileSync('.github/workflows/production-smoke.yml', 'utf8'))
  assert.equal(smoke.jobs.smoke['runs-on'], 'ubuntu-24.04')
})

/** A workflow expression's value: the operators and functions these conditions use mean the same in JavaScript. */
function evaluate(expression, { github = {}, vars = {}, needs = {}, cancelled = false }) {
  const code = expression
    .replace(/^\$\{\{|\}\}$/g, '')
    .replaceAll('.workflow_run.', '.workflow_run?.')
  const format = (text, value) => text.replace('{0}', value)
  return new Function('github', 'vars', 'needs', 'cancelled', 'format', `return (${code})`)(
    github,
    vars,
    needs,
    () => cancelled,
    format,
  )
}

test('a release starts by hand always and by itself only when switched on', () => {
  const { on, jobs, concurrency } = YAML.parse(
    readFileSync('.github/workflows/publish-web.yml', 'utf8'),
  )
  assert.equal(on.workflow_dispatch, null)
  assert.deepEqual(on.workflow_run, {
    workflows: ['Engine cache'],
    types: ['completed'],
    branches: ['main'],
  })
  for (const { cron } of on.schedule) {
    assert.match(cron, /^[1-9][\d,]* 0,6,12,18 \* \* \*$/)
  }
  const ref = 'refs/heads/main'
  const hand = { ref, event_name: 'workflow_dispatch', event: {}, run_id: 7 }
  const timer = { ...hand, event_name: 'schedule' }
  const engine = (conclusion) => ({
    ...hand,
    event_name: 'workflow_run',
    event: { workflow_run: { conclusion } },
  })
  const starts = (github, value) =>
    Boolean(evaluate(jobs.start.if, { github, vars: { FORGE_WEB_AUTO_RELEASE: value } }))
  for (const value of [undefined, '', 'off', 'true', 'dry', 'on']) {
    const switched = value === 'dry' || value === 'on'
    assert.equal(starts(timer, value), switched)
    assert.equal(starts(engine('success'), value), switched)
    assert.equal(starts(engine('failure'), value), switched)
    // Engine cache ran for a pull request.
    assert.equal(starts(engine('skipped'), value), false)
    assert.equal(starts(hand, value), false)
  }
  assert.equal(starts({ ...timer, ref: 'refs/heads/topic' }, 'on'), false)

  const builds = (github, mode) =>
    evaluate(jobs.build.if, { github, needs: { start: { outputs: { mode } } } })
  // `start` is skipped for a run by hand, and a skipped or failed job has no outputs, which read as ''.
  assert.equal(builds(hand, ''), true)
  assert.equal(builds({ ...hand, ref: 'refs/heads/topic' }, ''), false)
  assert.equal(builds(timer, ''), false)
  assert.equal(builds(timer, 'on'), true)
  assert.equal(builds(engine('success'), 'dry'), true)
  for (const [result, runs] of [
    ['success', true],
    ['failure', false],
    ['skipped', false],
  ]) {
    assert.equal(evaluate(jobs.publish.if, { needs: { build: { result } } }), runs)
  }

  // Self-started runs share a group; a run by hand is alone in its own, so nothing cancels or replaces it.
  const group = (github) => evaluate(concurrency.group, { github })
  assert.equal(concurrency['cancel-in-progress'], false)
  assert.equal(group(timer), group(engine('success')))
  assert.notEqual(group(hand), group(timer))
  assert.notEqual(group(hand), group({ ...hand, run_id: 8 }))
  assert.notEqual(group(engine('skipped')), group(timer))
})

test('only a real release can turn the publication run red, and the mode reaches publish.ts', () => {
  const { jobs } = YAML.parse(readFileSync('.github/workflows/publish-web.yml', 'utf8'))
  assert.equal(jobs.start['continue-on-error'], true)
  assert.equal(jobs.start.environment, undefined)
  for (const job of [jobs.build, jobs.publish]) {
    const tolerates = (mode) =>
      evaluate(job['continue-on-error'], { needs: { start: { outputs: { mode } } } })
    assert.deepEqual(['', 'on', 'dry'].map(tolerates), [false, false, true])
  }
  // Main's own checkout everywhere, never the commit of the run that triggered this one.
  for (const job of Object.values(jobs)) {
    const checkout = job.steps.find((step) => step.uses === 'actions/checkout@v4')
    assert.equal(checkout.with.ref, undefined)
  }
  // A rehearsal's commit may never ship.
  const maps = jobs.build.steps.find((step) => step.name === 'Upload private source maps')
  assert.equal(maps.if, "needs.start.outputs.mode != 'dry'")
  const release = jobs.publish.steps.find((step) => step.id === 'release')
  assert.equal(release.env.SELF_STARTED, '${{ needs.start.outputs.mode }}')
})

test('release notes follow only a run that released something', () => {
  const { jobs, concurrency } = YAML.parse(
    readFileSync('.github/workflows/release-notes.yml', 'utf8'),
  )
  const after = (conclusion) => ({
    event_name: 'workflow_run',
    event: { workflow_run: { conclusion } },
  })
  assert.equal(evaluate(jobs.released.if, { github: after('success') }), true)
  assert.equal(evaluate(jobs.released.if, { github: after('skipped') }), false)
  assert.match(jobs.released.steps[0].run, /artifacts\?name=deployed-release" --jq \.total_count/)
  const notes = (github, result, count) =>
    evaluate(jobs.notes.if, { github, needs: { released: { result, outputs: { count } } } })
  assert.equal(notes(after('success'), 'success', '1'), true)
  assert.equal(notes(after('success'), 'success', '0'), false)
  assert.equal(notes(after('success'), 'failure', ''), false)
  assert.equal(notes(after('failure'), 'skipped', ''), false)
  const hand = { event_name: 'workflow_dispatch', ref: 'refs/heads/main' }
  assert.equal(notes(hand, 'skipped', ''), true)
  // In a group for the whole workflow, a run without a release would replace a waiting one that has notes to publish.
  assert.equal(concurrency, undefined)
  assert.deepEqual(jobs.notes.concurrency, {
    group: 'forge-web-release-notes',
    'cancel-in-progress': false,
  })
})

test('browser jobs install Playwright browsers through the cached, bounded action', () => {
  const action = YAML.parse(readFileSync('.github/actions/playwright-browsers/action.yml', 'utf8'))
  const steps = action.runs.steps
  const cache = steps.find((step) => step.uses === 'actions/cache@v4')
  assert.equal(cache.with.path, '~/.cache/ms-playwright')
  assert.match(cache.with.key, /steps\.version\.outputs\.version/)
  const deps = steps.find((step) => step.name === 'Install OS dependencies')
  assert.equal(deps.if, undefined)
  assert.match(deps.run, /playwright install-deps --dry-run \$BROWSERS/)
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
  const installs = Object.keys(workflow.jobs).filter((name) =>
    workflow.jobs[name].steps.some((step) => step.uses === './.github/actions/playwright-browsers'),
  )
  assert.deepEqual(installs.sort(), ['frontend', 'runtime', 'storybook', 'ui'])
})

test('browser OS packages install only when the image lacks a library, never for fonts alone', () => {
  const action = YAML.parse(readFileSync('.github/actions/playwright-browsers/action.yml', 'utf8'))
  const command = action.runs.steps.find((step) => step.name === 'Install OS dependencies').run
  const dir = mkdtempSync(join(tmpdir(), 'ci-browser-deps-'))
  try {
    const log = join(dir, 'log')
    const stub = (name, body) => {
      writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
      chmodSync(join(dir, name), 0o755)
    }
    // Playwright 1.58's dry-run line on a non-root runner with sudo.
    stub(
      'bun',
      `if [ "$5" = --dry-run ]; then echo 'sudo -- sh -c "apt-get update&& apt-get install -y --no-install-recommends libnss3 libgbm1 fonts-unifont xfonts-scalable"'; else echo "bun $*" >> "${log}"; fi`,
    )
    stub('dpkg-query', `case " $INSTALLED " in *" $3 "*) printf installed ;; *) exit 1 ;; esac`)
    stub('sudo', `echo "sudo $*" >> "${log}"`)
    const invoke = (installed) => {
      rmSync(log, { force: true })
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', command], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          BROWSERS: 'chromium',
          INSTALLED: installed,
        },
      })
      assert.equal(result.status, 0, result.stderr)
      return { stdout: result.stdout, calls: spawnSync('cat', [log], { encoding: 'utf8' }).stdout }
    }
    const full = invoke('libnss3 libgbm1 fonts-unifont xfonts-scalable')
    assert.equal(full.calls, '')
    assert.match(full.stdout, /skipped fonts: none/)
    const fonts = invoke('libnss3 libgbm1')
    assert.equal(fonts.calls, '')
    assert.match(fonts.stdout, /skipped fonts: fonts-unifont xfonts-scalable/)
    const library = invoke('libnss3 fonts-unifont xfonts-scalable')
    assert.match(library.stdout, /Missing browser libraries, installing: libgbm1/)
    assert.match(library.calls, /^sudo rm -f .*microsoft-prod/m)
    assert.match(library.calls, /^bun x --bun playwright install-deps chromium$/m)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runtime lanes start from the built artifact while JVM checks run beside them', () => {
  const build = workflow.jobs['browser-runtime'].steps.find(
    (step) => step.name === 'Build browser runtime',
  ).run
  // CI builds the engine with the command a release compiles it with (publish-web.yml, `ENGINE_BUILD`).
  assert.match(build, / -c "\$ENGINE_BUILD"$/)
  assert.equal(
    workflow.env.ENGINE_BUILD,
    'bun run browser:assets -Pkotlin.compiler.execution.strategy=in-process',
  )
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(scripts['browser:assets'], './leyline/gradlew -p browser-engine browserAssets')
  const checks = workflow.jobs['browser-runtime-test']
  const run = checks.steps.find((step) => step.name === 'Check browser runtime').run
  assert.match(run, /gradlew -p browser-engine check /)
  assert.ok(!workflow.jobs.runtime.needs.includes('browser-runtime-test'))
  assert.ok(workflow.jobs.gate.needs.includes('browser-runtime-test'))
  assert.ok(workflow.jobs.report.needs.includes('browser-runtime-test'))
  // The Kotlin check's JUnit results reach the report.
  const upload = checks.steps.find(
    (step) => step.with?.name === 'test-results-browser-runtime-test',
  )
  assert.match(upload.with.path, /^browser-engine\/build\/test-results\/$/m)
  for (const job of ['browser-runtime', 'browser-runtime-test', 'wasm-parity']) {
    const gradle = workflow.jobs[job].steps.find((step) => step.uses === './.github/actions/gradle')
    assert.equal(gradle.with['cache-read-only'], "${{ github.ref != 'refs/heads/main' }}")
  }
  // Publication builds through the same Gradle setup (cache and Maven Central mirror) before its build.
  const release = YAML.parse(readFileSync('.github/workflows/publish-web.yml', 'utf8')).jobs.build
  const setup = release.steps.findIndex((step) => step.uses === './.github/actions/gradle')
  assert.equal(release.steps[setup].with['cache-read-only'], true)
  assert.ok(setup < release.steps.findIndex((step) => step.name === 'Build engine'))
})

test('the Wasm parity gate runs beside the runtime lanes and gates the run', () => {
  const steps = workflow.jobs['wasm-parity'].steps
  const gate = steps.findIndex((step) => step.name === 'Wasm parity gate')
  // The gate's recording depends on catalogIndex, so it reads the indexed catalog as the release does.
  assert.match(steps[gate].run, / -c "\$PARITY_COMMAND"$/)
  assert.match(workflow.env.PARITY_COMMAND, /^\.\/leyline\/gradlew -p browser-engine wasmParity /)
  // The module needs a Node that validates WasmGC with exnref, on the PATH before the first Gradle daemon starts.
  const nodes = steps.filter((step) => step.uses === 'actions/setup-node@v4')
  assert.deepEqual(
    nodes.map((step) => step.with['node-version']),
    [26],
  )
  assert.ok(steps.indexOf(nodes[0]) < steps.findIndex((step) => /gradlew/.test(step.run ?? '')))
  // Nothing but the CI gate and the report waits for it.
  assert.deepEqual(
    Object.keys(workflow.jobs).filter((name) =>
      [workflow.jobs[name].needs ?? []].flat().includes('wasm-parity'),
    ),
    ['report', 'gate'],
  )
})

test('the parity gate plays the engine the run built, checked against its own key', () => {
  const { needs, steps } = workflow.jobs['wasm-parity']
  const at = (name) => steps.findIndex((step) => step.name === name)
  assert.ok(needs.includes('browser-runtime'))
  const check = steps[at('Check the engine this run built')]
  assert.match(check.run, /runtime-artifact\.mjs verify browser ci-runtime\/browser-engine\n/)
  assert.match(
    check.run,
    /engine-cache\.mjs accept ci-runtime\/browser-engine runtime-artifacts\/engine-cache\.json "\$ENGINE" >> "\$GITHUB_OUTPUT"$/,
  )
  // The key comes from this job's checkout, not from the artifact, and a wrong engine fails the job.
  assert.equal(check.env.ENGINE, '${{ steps.keys.outputs.engine }}')
  assert.equal(check['continue-on-error'], undefined)
  const gate = steps[at('Wasm parity gate')]
  assert.equal(gate.env.MODULE, '${{ steps.engine.outputs.module }}')
  assert.match(gate.run, /-PwasmModuleDir=\$MODULE/)
  assert.ok(at('Check the engine this run built') < at('Wasm parity gate'))
  // The manifest travels beside the release it describes.
  const seal = workflow.jobs['browser-runtime'].steps.find(
    (step) => step.name === 'Seal browser runtime',
  )
  assert.match(seal.run, /cp browser-engine\/build\/engine-cache\.json runtime-artifacts\//)
})

test('every pull request push runs the parity gate and the runtime lanes', () => {
  assert.equal(workflow.concurrency.group, 'web-ci-${{ github.ref }}')
  assert.equal(workflow.concurrency['cancel-in-progress'], "${{ github.ref != 'refs/heads/main' }}")
  assert.equal(workflow.jobs.gate.name, 'CI gate')
  assert.ok(!JSON.stringify(workflow).includes('ci:extended'))
  const parity = workflow.jobs['wasm-parity'].steps.find((step) => step.name === 'Wasm parity gate')
  assert.equal(parity.if, "steps.plan.outputs.play != 'none'")
  const built = "needs.changes.outputs.run-tests == 'true' && needs.changes.outputs.kind == 'full'"
  assert.equal(workflow.jobs['browser-runtime-test'].if, built)
  assert.equal(workflow.jobs['wasm-parity'].if, built)
  assert.equal(workflow.jobs.runtime.if, built)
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

test('no lane or published release chooses an engine runtime: every browser runs Wasm', () => {
  const workflows = ['web-ci.yml', 'publish-web.yml'].map((name) =>
    readFileSync(`.github/workflows/${name}`, 'utf8'),
  )
  for (const text of workflows) {
    assert.doesNotMatch(text, /FORGE_WEB_ENGINE_RUNTIME|WASM_SHARE|cheerpj/i)
  }
  assert.doesNotMatch(readFileSync('tools/lib/playwright-env.ts', 'utf8'), /ENGINE_RUNTIME/)
})

test('the parity matrix rejects a seed whose game seeds overflow a Java int', () => {
  // Game seeds are seed * 10000 + index; 214747 is the largest seed whose 10000 games fit.
  const directory = mkdtempSync(join(tmpdir(), 'parity-seed-'))
  try {
    const run = (seed) =>
      spawnSync(
        'node',
        [
          'browser-engine/tools/wasm-parity-matrix.ts',
          '--out',
          join(directory, 'm.tsv'),
          `--seed=${seed}`,
        ],
        { encoding: 'utf8' },
      )
    // The largest seed passes the check; the script then reads the Leyline decks, absent in the UI job.
    assert.doesNotMatch(run(214747).stderr, /--seed must be/)
    for (const seed of [214748, -1, 1.5]) {
      const result = run(seed)
      assert.notEqual(result.status, 0)
      assert.match(result.stderr, /--seed must be a whole number from 0 to 214747/)
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('the nightly wide Wasm parity run takes a dated or given seed, reports, and fails on a module fault', () => {
  const nightly = YAML.parse(readFileSync('.github/workflows/wasm-parity-nightly.yml', 'utf8'))
  assert.equal(nightly.on.schedule.length, 1)
  assert.equal(nightly.on.workflow_dispatch.inputs.seed.required, false)
  assert.deepEqual(nightly.permissions, { contents: 'read' })
  const { steps } = nightly.jobs.wide
  const seed = steps.find((step) => step.id === 'seed').run
  assert.match(seed, /\$\{INPUT_SEED:-\$\(\( \$\(date -u \+%s\) \/ 86400 \)\)\}/)
  const run = steps.find((step) => step.name === 'Run wide Wasm parity')
  // The script exits 1 on any `module` verdict; nothing may swallow it.
  assert.match(run.run, /^bun run engine:wasm-parity-wide -- --seed "\$SEED" /)
  assert.equal(run['continue-on-error'], undefined)
  const summary = steps.find((step) => step.name === 'Write the report to the job summary')
  assert.match(summary.run, /wide\.md/)
  assert.match(summary.run, /GITHUB_STEP_SUMMARY/)
  const upload = steps.find((step) => step.uses === 'actions/upload-artifact@v4')
  for (const file of ['wide.md', 'verdicts.tsv', 'control-verdicts.tsv']) {
    assert.ok(upload.with.path.includes(`wasm-parity/${file}`), file)
  }
  for (const step of [summary, upload]) {
    assert.equal(step.if, '${{ !cancelled() }}')
  }
  // Never part of Web CI's required gate.
  assert.ok(!readFileSync('.github/workflows/web-ci.yml', 'utf8').includes('wasm-parity-wide'))
})

test('Storybook checks the built catalogue beside the UI job and gates the run', () => {
  const storybook = workflow.jobs.storybook
  assert.equal(storybook.needs, 'changes')
  const runs = storybook.steps.map((step) => step.run ?? '').join('\n')
  assert.match(runs, /bun run build-storybook/)
  assert.match(runs, /playwright test -c e2e\/storybook\/storybook\.config\.ts/)
  // The runtime lanes do not wait for it; the gate and the report do.
  assert.ok(!workflow.jobs.runtime.needs.includes('storybook'))
  assert.ok(workflow.jobs.gate.needs.includes('storybook'))
  assert.ok(workflow.jobs.report.needs.includes('storybook'))
})

test('saved engine messages are checked on the built engine, beside the runtime lanes', () => {
  const job = workflow.jobs['engine-messages']
  assert.deepEqual(job.needs, ['changes', 'browser-runtime'])
  assert.match(job.if, /kind == 'full'/)
  const runs = job.steps.map((step) => step.run ?? '').join('\n')
  assert.match(runs, /runtime-artifact\.mjs verify browser ci-runtime\/browser-engine/)
  assert.match(runs, /engine:messages --check --engine ci-runtime\/browser-engine/)
  const node = job.steps.find((step) => step.uses === 'actions/setup-node@v4')
  assert.equal(node.with['node-version'], 26)
  assert.ok(!workflow.jobs.runtime.needs.includes('engine-messages'))
  assert.ok(workflow.jobs.gate.needs.includes('engine-messages'))
  assert.ok(workflow.jobs.report.needs.includes('engine-messages'))
})

test('a verified engine cache entry replaces the Gradle build, never the release step', () => {
  const steps = workflow.jobs['browser-runtime'].steps
  const named = (name) => steps.find((step) => step.name === name)
  const at = (name) => steps.indexOf(named(name))
  const hit = "steps.engine-cache.outputs.hit != 'true'"
  // A dispatch builds fresh by default; the pin's dispatch passes no inputs.
  const fresh = workflow.on.workflow_dispatch.inputs['fresh-engine']
  assert.equal(fresh.default, true)
  assert.equal(named('Restore built engine').uses, './.github/actions/engine-cache')
  assert.equal(
    named('Restore built engine').if,
    "github.event_name != 'workflow_dispatch' || !inputs.fresh-engine",
  )
  for (const name of ['Prepare pinned Forge dependencies', 'Build browser runtime']) {
    assert.equal(named(name).if, hit)
  }
  assert.equal(steps.find((step) => step.uses === './.github/actions/forge-maven').if, hit)
  assert.equal(
    named('Assemble browser runtime from the cached engine').if,
    "steps.engine-cache.outputs.hit == 'true'",
  )
  assert.match(
    named('Assemble browser runtime from the cached engine').run,
    /node browser-engine\/tools\/build-browser-release\.mjs/,
  )
  // Saved only from a fresh build, with the manifest that the restore verifies.
  assert.equal(named('Save built engine').if, `${hit} && steps.engine-cache.outputs.key`)
  assert.ok(at('Record built engine for the cache') > at('Build browser runtime'))
  assert.ok(at('Save built engine') > at('Record built engine for the cache'))
  // The entry is exactly what the manifest verifies.
  const restore = engineCache.find((step) => step.id === 'restore')
  for (const step of [restore, named('Save built engine')]) {
    assert.deepEqual(step.with.path.split('\n').sort(), [...CACHED_PATHS, MANIFEST].sort())
  }
  // One path list everywhere: it is part of the cache's identity.
  assert.equal(named('Save built engine').with.path, restore.with.path)
  assert.ok(at('Restore built engine') < at('Install build dependencies'))
  assert.ok(at('Seal browser runtime') > at('Assemble browser runtime from the cached engine'))
  // The publishers' asset check runs on the release both build paths produce, before it is sealed.
  assert.equal(named('Check release assets').if, undefined)
  assert.match(
    named('Check release assets').run,
    /node tools\/release\/check-release-assets\.mjs client\/public/,
  )
  assert.ok(at('Check release assets') > at('Assemble browser runtime from the cached engine'))
  assert.ok(at('Seal browser runtime') > at('Check release assets'))
})

test('the engine cache action reports a hit only for a verified entry and leaves nothing behind otherwise', () => {
  const [key, restore, verify] = engineCache
  // A key that cannot be computed means no restore, so a fresh build.
  assert.equal(key['continue-on-error'], true)
  assert.equal(restore.if, 'steps.key.outputs.key')
  assert.equal(restore.uses, 'actions/cache/restore@v4')
  assert.equal(restore.with['restore-keys'], undefined)
  assert.equal(verify.if, 'steps.key.outputs.key')
  assert.equal(verify.env.RESTORED, '${{ steps.restore.outputs.cache-hit }}')
  assert.equal(engineCache.length, 3)
  const dir = mkdtempSync(join(tmpdir(), 'ci-engine-cache-'))
  try {
    writeFileSync(
      join(dir, 'node'),
      '#!/bin/sh\necho "$2" >> "$CALLS"\n[ "$2" != verify ] || exit "$VERIFY"\n',
    )
    chmodSync(join(dir, 'node'), 0o755)
    const invoke = (restored, status) => {
      const [calls, output] = [join(dir, 'calls'), join(dir, 'output')]
      writeFileSync(calls, '')
      writeFileSync(output, '')
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', verify.run], {
        encoding: 'utf8',
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          KEY: 'k',
          RESTORED: restored,
          VERIFY: status,
          CALLS: calls,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: join(dir, 'summary'),
        },
      })
      assert.equal(result.status, 0, result.stderr)
      return [readFileSync(calls, 'utf8').trim(), readFileSync(output, 'utf8').trim()]
    }
    assert.deepEqual(invoke('true', '0'), ['verify', 'hit=true'])
    // `verify` itself discards an entry it rejects.
    assert.deepEqual(invoke('true', '1'), ['verify', ''])
    for (const miss of ['', 'false']) {
      assert.deepEqual(invoke(miss, '0'), ['discard', ''])
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('publication ships the engine main built, compiles it otherwise and never saves one', () => {
  const publish = YAML.parse(readFileSync('.github/workflows/publish-web.yml', 'utf8'))
  const { steps } = publish.jobs.build
  const at = (name) => steps.findIndex((step) => step.name === name)
  const uses = (action) => steps.find((step) => step.uses === action)
  // The key main stores its entry under: the same command, Java and Node.
  const main = YAML.parse(readFileSync('.github/workflows/engine-cache.yml', 'utf8'))
  const stored = main.jobs.engine
  assert.equal(publish.env.ENGINE_BUILD, main.env.ENGINE_BUILD)
  assert.equal(publish.jobs.build['runs-on'], stored['runs-on'])
  for (const setup of ['actions/setup-java@v4', 'actions/setup-node@v4', 'oven-sh/setup-bun@v2']) {
    assert.deepEqual(uses(setup).with, stored.steps.find((step) => step.uses === setup).with)
  }
  const restore = steps[at('Restore built engine')]
  assert.equal(restore.uses, './.github/actions/engine-cache')
  assert.equal(restore.if, undefined)
  assert.ok(steps.indexOf(uses('actions/setup-java@v4')) < at('Restore built engine'))
  assert.ok(at('Restore built engine') < at('Install dependencies'))
  assert.ok(steps.every((step) => !/^actions\/cache(\/save)?@/.test(step.uses ?? '')))

  const miss = "steps.engine-cache.outputs.hit != 'true'"
  for (const step of [
    uses('extractions/setup-just@v2'),
    uses('./.github/actions/gradle'),
    uses('./.github/actions/forge-maven'),
    steps[at('Prepare pinned Forge dependencies')],
    steps[at('Build engine')],
  ]) {
    assert.equal(step.if, miss)
  }
  assert.match(steps[at('Build engine')].run, /^bash -eo pipefail -c "\$ENGINE_BUILD"\n/)
  const assemble = steps[at('Assemble engine release from the cached engine')]
  assert.equal(assemble.if, "steps.engine-cache.outputs.hit == 'true'")
  assert.equal(assemble.run, 'node browser-engine/tools/build-browser-release.mjs')
  const page = steps[at('Build production web')]
  assert.equal(page.if, undefined)
  assert.match(page.run, /\nbun run build\nnode tools\/release\/check-release-assets\.mjs dist\n$/)
  assert.ok(at('Build engine') < at('Build production web'))
  assert.ok(steps.indexOf(assemble) < at('Build production web'))
})

test('the parity gate reuses only stored passes and stores only fresh passes', () => {
  const steps = workflow.jobs['wasm-parity'].steps
  const named = (name) => steps.find((step) => step.name === name)
  assert.match(
    named('Compute Wasm parity keys').if,
    /^github\.event_name != 'workflow_dispatch' \|\| !inputs\.fresh-engine$/,
  )
  assert.equal(named('Compute Wasm parity keys')['continue-on-error'], true)
  assert.match(named('Decide what to play').run, /engine-cache\.mjs parity-plan "\$KEY" "\$GAMES"/)
  assert.equal(named('Decide what to play').if, undefined)
  // Only a pass of the games under this key leaves the puzzle starts alone to play.
  assert.match(
    named('Wasm parity gate').run,
    /if \[\[ "\$PLAY" == starts \]\]; then\n.*PARITY_STARTS"\n/,
  )
  assert.match(workflow.env.PARITY_STARTS, /^-PwasmParityGames=wasm-parity\/no-games\.tsv /)
  assert.deepEqual(
    readFileSync('browser-engine/wasm-parity/no-games.tsv', 'utf8')
      .split('\n')
      .filter((line) => line && !line.startsWith('#')),
    [],
  )
  // Verdicts are written after a passing gate; the games' only when they were played.
  assert.ok(
    steps.indexOf(named('Record Wasm parity verdicts')) > steps.indexOf(named('Wasm parity gate')),
  )
  const passed = "steps.parity.outcome == 'success' && steps.keys.outputs"
  assert.equal(named('Record Wasm parity verdicts').if, `${passed}.key`)
  assert.equal(named('Save Wasm parity verdict').if, `${passed}.key`)
  assert.equal(
    named('Save Wasm parity games verdict').if,
    `${passed}.games && steps.plan.outputs.play == 'all'`,
  )
  assert.match(named('Record Wasm parity verdicts').env.GAMES, /play == 'all' && /)
  for (const [verdict, path, key] of [
    ['verdict', VERDICT, 'key'],
    ['games verdict', GAMES_VERDICT, 'games'],
  ]) {
    for (const step of [`Restore Wasm parity ${verdict}`, `Save Wasm parity ${verdict}`]) {
      assert.equal(named(step).with.path, path)
      assert.equal(named(step).with.key, `\${{ steps.keys.outputs.${key} }}`)
    }
  }
  assert.ok(
    steps.indexOf(named('Compute Wasm parity keys')) <
      steps.indexOf(named('Install build dependencies')),
  )
})

test('main fills its own engine cache under the keys Web CI reads', () => {
  const cache = YAML.parse(readFileSync('.github/workflows/engine-cache.yml', 'utf8'))
  // It runs from the default branch after main's Web CI, whether or not that run reused a proof.
  assert.deepEqual(cache.on, {
    workflow_run: { workflows: [workflow.name], types: ['completed'], branches: ['main'] },
  })
  assert.equal(cache.concurrency['cancel-in-progress'], false)
  assert.deepEqual(cache.permissions, { contents: 'read' })
  assert.deepEqual(cache.env, workflow.env)
  const setup = (job, uses) => job.steps.find((step) => step.uses === uses).with
  for (const [name, source] of [
    ['engine', 'browser-runtime'],
    ['parity', 'wasm-parity'],
  ]) {
    const job = cache.jobs[name]
    const web = workflow.jobs[source]
    assert.equal(job.if, "github.event.workflow_run.event == 'push'")
    assert.equal(job['runs-on'], web['runs-on'])
    // Main's own checkout, and no artifact of the run that triggered it.
    assert.deepEqual(setup(job, 'actions/checkout@v4'), {
      submodules: 'recursive',
      'persist-credentials': false,
    })
    assert.ok(job.steps.every((step) => !/download-artifact/.test(step.uses ?? '')))
    // The JDK and Node versions are key inputs; the path list is part of the cache's identity.
    for (const uses of ['actions/setup-node@v4', 'actions/setup-java@v4']) {
      assert.deepEqual(setup(job, uses), setup(web, uses))
    }
    const { path } = setup(web, 'actions/cache/save@v4')
    assert.equal(setup(job, 'actions/cache/restore@v4').path, path)
    assert.equal(setup(job, 'actions/cache/restore@v4')['lookup-only'], true)
    assert.equal(setup(job, 'actions/cache/save@v4').path, path)
    assert.equal(setup(job, './.github/actions/gradle')['cache-read-only'], true)
    // Everything after the lookup runs only on a miss.
    const lookup = job.steps.findIndex((step) => step.id === 'stored')
    for (const step of job.steps.slice(lookup + 1)) {
      assert.ok(step.if.startsWith("steps.stored.outputs.cache-hit != 'true'"), step.name)
    }
  }
  // The gate plays the entry the engine job left, once it matches its manifest and key.
  const { needs, steps } = cache.jobs.parity
  assert.equal(needs, 'engine')
  const restore = steps.find((step) => step.name === 'Restore built engine')
  assert.equal(restore.with['fail-on-cache-miss'], true)
  assert.equal(restore.with.path, setup(cache.jobs.engine, 'actions/cache/save@v4').path)
  const gate = steps.find((step) => step.name === 'Wasm parity gate').run
  assert.match(gate, /^node tools\/ci\/engine-cache\.mjs verify "\$ENGINE"\n/)
  assert.match(gate, /-PwasmModuleDir=\$PWD\/browser-engine\/build\/wasm"/)
  assert.ok(gate.indexOf('-c "$PARITY_COMMAND"') < gate.indexOf('verdict-write'))
})

test('every job that installs a browser names an Ubuntu image Playwright supports', () => {
  for (const file of readdirSync('.github/workflows')) {
    const { jobs } = YAML.parse(readFileSync(join('.github/workflows', file), 'utf8'))
    for (const [name, job] of Object.entries(jobs)) {
      if (job.steps?.some((step) => step.uses === './.github/actions/playwright-browsers')) {
        assert.equal(job['runs-on'], 'ubuntu-24.04', `${file}: ${name}`)
      }
    }
  }
})
