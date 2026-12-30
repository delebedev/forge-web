import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  CACHED_PATHS,
  GAMES_VERDICT,
  MANIFEST,
  VERDICT,
  accept,
  discard,
  engineBuildTree,
  engineInputs,
  engineKey,
  gamePuzzles,
  gamesKey,
  parityInputs,
  parityKey,
  parityPlan,
  reusableVerdict,
  seal,
  verify,
  writeVerdict,
} from './engine-cache.mjs'

function engineOutput() {
  const root = mkdtempSync(join(tmpdir(), 'engine-cache-'))
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  write('browser-engine/build/wasm/engine-wasm.wasm.gz', 'module')
  write('browser-engine/build/wasm/engine-wasm-runtime.js', 'loader')
  write('browser-engine/build/release-brotli/0.br', 'encoded')
  write('client/public/browser-engine/catalog/manifest.json', '{}')
  write('client/public/browser-engine/catalog/catalog.zip', 'zip')
  return { root, write }
}

test('the key changes with any input and is stable otherwise', () => {
  const inputs = [
    ['leyline', 'a'],
    ['browser-engine', 'b'],
  ]
  assert.equal(engineKey(inputs), engineKey(structuredClone(inputs)))
  assert.match(engineKey(inputs), /^browser-engine-v1-[0-9a-f]{32}$/)
  assert.notEqual(
    engineKey(inputs),
    engineKey([
      ['leyline', 'a'],
      ['browser-engine', 'c'],
    ]),
  )
  const key = engineKey(inputs)
  assert.ok(parityKey(key, [['node', 'v26']]).startsWith(`${key}-parity-`))
  assert.notEqual(parityKey(key, [['node', 'v26']]), parityKey(key, [['node', 'v27']]))
  assert.notEqual(parityKey(key, [['node', 'v26']]), gamesKey(key, [['node', 'v26']]))
})

test('changes confined to parity or release assembly preserve the Gradle input hash', () => {
  const { root, write } = engineOutput()
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  const commit = () => {
    git('add', 'browser-engine', 'content')
    git(
      '-c',
      'user.email=cache@example.test',
      '-c',
      'user.name=Cache Test',
      'commit',
      '-qm',
      'inputs',
    )
  }
  try {
    git('init', '-q')
    write('.gitignore', 'browser-engine/build/\n')
    const source = 'browser-engine/src/main/kotlin/Runtime.kt'
    const separateInputs = [
      'browser-engine/src/wasmParity/kotlin/Parity.kt',
      'browser-engine/wasm-parity/games.tsv',
      'browser-engine/tools/wasm-parity.ts',
      'browser-engine/tools/build-browser-release.mjs',
      'browser-engine/runtime.md',
    ]
    const guide = 'content/draft-guides/NEO.json'
    const guideDocs = 'content/draft-guides/README.md'
    for (const path of [source, ...separateInputs, guide, guideDocs]) {
      write(path, 'initial')
    }
    commit()
    const guides = () => engineBuildTree(root, true, 'content/draft-guides')
    const originalGuides = guides()
    write(guideDocs, 'changed')
    assert.deepEqual(guides(), originalGuides)
    commit()
    assert.deepEqual(guides(), originalGuides)
    write(guide, 'changed')
    assert.throws(guides, /NEO\.json/)
    commit()
    assert.notDeepEqual(guides(), originalGuides)
    const original = engineBuildTree(root, true)
    for (const path of separateInputs) {
      write(path, 'changed')
    }
    assert.deepEqual(engineBuildTree(root, true), original)
    commit()
    assert.deepEqual(engineBuildTree(root, true), original)
    write(source, 'changed')
    assert.throws(() => engineBuildTree(root, true), /Runtime\.kt/)
    commit()
    assert.notDeepEqual(engineBuildTree(root, true), original)
    // A Markdown file among the sources could be a resource.
    const sources = engineBuildTree(root, true)
    write('browser-engine/src/main/resources/help.md', 'text')
    commit()
    assert.notDeepEqual(engineBuildTree(root, true), sources)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// The Classify changes job checks out without submodules; the engine jobs compute the key with them.
const recursive = existsSync('leyline/forge/pom.xml')

test(
  'the key covers the pins, the engine sources, the toolchain and the build command',
  {
    skip: !recursive && 'needs the recursive checkout',
  },
  () => {
    const env = { ENGINE_BUILD: 'build', PARITY_COMMAND: 'parity' }
    const names = engineInputs(process.cwd(), env, { clean: false }).map(([name]) => name)
    for (const name of [
      'leyline',
      'forge',
      'browser-engine',
      'browser-engine/tools/build-browser-catalog.py',
      'content/card-images.sqlite',
      'content/card-printings.json.gz',
      'content/draft-guides',
      'jdk',
      'python',
      'command',
    ]) {
      assert.ok(names.includes(name), name)
    }
    const parity = parityInputs(process.cwd(), env, { clean: false }).map(([name]) => name)
    for (const name of [
      'browser-engine/src/wasmParity',
      'browser-engine/wasm-parity',
      'e2e/fixtures',
      'client/public/challenges',
      'browser-engine/tools/wasm-parity.ts',
      'node',
    ]) {
      assert.ok(parity.includes(name), name)
    }
    // The games read only the puzzles the matrix names, so another puzzle's change keeps their verdict.
    const games = parityInputs(process.cwd(), env, { clean: false, games: true }).map(
      ([name]) => name,
    )
    assert.ok(games.includes('e2e/fixtures/catalog-combat.pzl'))
    for (const name of ['e2e/fixtures', 'client/public/challenges']) {
      assert.ok(!games.includes(name), name)
    }
    assert.deepEqual(
      parity.filter((name) => !games.includes(name)),
      ['e2e/fixtures', 'client/public/challenges'],
    )
    assert.throws(
      () => engineInputs(process.cwd(), {}, { clean: false }),
      /ENGINE_BUILD is not set/,
    )
  },
)

test('a restored entry passes only when it matches its manifest and key', () => {
  const { root, write } = engineOutput()
  try {
    seal(root, 'k1')
    verify(root, 'k1')
    assert.throws(() => verify(root, 'k2'), /stored under k1/)
    write('client/public/browser-engine/catalog/catalog.zip', 'zap')
    assert.throws(() => verify(root, 'k1'), /catalog\.zip/)
    write('client/public/browser-engine/catalog/catalog.zip', 'zip')
    write('client/public/browser-engine/catalog/extra.json', '{}')
    assert.throws(() => verify(root, 'k1'), /extra\.json/)
    rmSync(join(root, 'client/public/browser-engine/catalog/extra.json'))
    rmSync(join(root, CACHED_PATHS[0]))
    assert.throws(() => verify(root, 'k1'), /engine-wasm\.wasm\.gz/)
    discard(root)
    for (const path of [...CACHED_PATHS, MANIFEST]) {
      assert.throws(() => readFileSync(join(root, path)))
    }
    assert.throws(() => verify(root, 'k1'), /ENOENT/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('sealing refuses an incomplete build', () => {
  const { root } = engineOutput()
  try {
    rmSync(join(root, CACHED_PATHS[1]))
    assert.throws(() => seal(root, 'k1'), /engine-wasm-runtime\.js/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the parity gate accepts only the module built under its own key', () => {
  const { root, write } = engineOutput()
  const release = join(root, 'release')
  const manifest = join(root, MANIFEST)
  try {
    seal(root, 'k1')
    write('release/wasm/engine-wasm.wasm.gz', 'module')
    write('release/wasm/engine-wasm-runtime.js', 'loader')
    assert.equal(accept(release, manifest, 'k1'), join(release, 'wasm'))
    assert.throws(() => accept(release, manifest, 'k2'), /built under k1, not k2/)
    write('release/wasm/engine-wasm.wasm.gz', 'another')
    assert.throws(() => accept(release, manifest, 'k1'), /engine-wasm\.wasm\.gz is not the one/)
    write('release/wasm/engine-wasm.wasm.gz', 'module')
    write('release/wasm/engine-wasm-runtime.js', 'another')
    assert.throws(() => accept(release, manifest, 'k1'), /engine-wasm-runtime\.js is not the one/)
    write('release/wasm/engine-wasm-runtime.js', 'loader')
    write('release/wasm/engine-wasm.wasm', 'uncompressed')
    assert.throws(() => accept(release, manifest, 'k1'), /uncompressed/)
    rmSync(join(release, 'wasm'), { recursive: true })
    assert.throws(() => accept(release, manifest, 'k1'), /is not the one/)
    rmSync(manifest)
    assert.throws(() => accept(release, manifest, 'k1'), /ENOENT/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the game matrix names the puzzles its games read outside Leyline', () => {
  assert.deepEqual(
    gamePuzzles(
      [
        '# comment\t1\t../../../e2e/fixtures/no.pzl\t-\tpuzzle',
        'a\t1\tdeck.txt\tdeck.txt\tai-vs-ai',
        'b\t1\t../../../e2e/fixtures/yes.pzl\t-\tpuzzle',
        'c\t1\t../puzzles/leyline.pzl\t-\tpuzzle',
        'd\t1\t../../../browser-engine/wasm-parity/own.pzl\t-\tpuzzle\t2000',
      ].join('\n'),
    ),
    ['e2e/fixtures/yes.pzl'],
  )
})

test('the gate plays only what no stored pass covers', () => {
  const { root } = engineOutput()
  try {
    assert.equal(parityPlan(root, 'k', 'g'), 'all')
    writeVerdict(root, 'g', {}, GAMES_VERDICT)
    assert.equal(parityPlan(root, 'k', 'g'), 'starts')
    assert.equal(parityPlan(root, 'k', 'g2'), 'all')
    // A pass of the games alone is not a pass of the gate.
    assert.equal(parityPlan(root, 'g', 'g2'), 'all')
    writeVerdict(root, 'k', {})
    assert.equal(parityPlan(root, 'k', 'g'), 'none')
    assert.equal(parityPlan(root, '', ''), 'all')
    assert.equal(parityPlan(root, undefined, undefined), 'all')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('only a stored pass under the same key is reused', () => {
  const { root, write } = engineOutput()
  try {
    assert.equal(reusableVerdict(root, 'k1'), null)
    writeVerdict(root, 'k1', { GITHUB_RUN_ID: '42' })
    assert.equal(reusableVerdict(root, 'k1'), '42')
    assert.equal(reusableVerdict(root, 'k2'), null)
    write(VERDICT, JSON.stringify({ schema: 1, key: 'k1', verdict: 'fail', run: '42' }))
    assert.equal(reusableVerdict(root, 'k1'), null)
    write(VERDICT, 'not json')
    assert.equal(reusableVerdict(root, 'k1'), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
