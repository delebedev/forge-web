import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  CACHED_PATHS,
  MANIFEST,
  VERDICT,
  discard,
  engineInputs,
  engineKey,
  parityInputs,
  parityKey,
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
  write('public/browser-engine/catalog/manifest.json', '{}')
  write('public/browser-engine/catalog/catalog.zip', 'zip')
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
      'server/assets/card-images.sqlite',
      'jdk',
      'python',
      'command',
    ]) {
      assert.ok(names.includes(name), name)
    }
    const parity = parityInputs(process.cwd(), env, { clean: false }).map(([name]) => name)
    for (const name of [
      'e2e/fixtures',
      'public/challenges',
      'scripts/engine/wasm-parity.ts',
      'node',
    ]) {
      assert.ok(parity.includes(name), name)
    }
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
    write('public/browser-engine/catalog/catalog.zip', 'zap')
    assert.throws(() => verify(root, 'k1'), /catalog\.zip/)
    write('public/browser-engine/catalog/catalog.zip', 'zip')
    write('public/browser-engine/catalog/extra.json', '{}')
    assert.throws(() => verify(root, 'k1'), /extra\.json/)
    rmSync(join(root, 'public/browser-engine/catalog/extra.json'))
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
