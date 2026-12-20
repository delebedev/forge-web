// Web CI's engine cache (docs/ci.md, "Engine cache"): the Gradle-built part of the browser runtime and the
// Wasm parity verdict, keyed by every input that shapes them. A key that cannot be computed, a restored entry
// that fails its manifest and a stored verdict that is not a pass all fall back to a fresh build or gate.
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The Gradle build tree excludes the separate tools and parity inputs. Track the catalog tool explicitly;
// release assembly is always fresh, and parity has its own key.
const ENGINE_TREE_EXCLUSIONS = [
  'browser-engine/src/wasmParity',
  'browser-engine/wasm-parity',
  'browser-engine/tools',
]
const ENGINE_PATHS = [
  'browser-engine/tools/build-browser-catalog.py',
  'content/card-images.sqlite',
  'tools/dev/bootstrap.mjs',
]
// What the parity gate reads beyond the engine build: the replay scripts and what they import, the puzzles the
// recorder starts (Leyline's decks and puzzles come with its pin) and the lockfile that pins protobufjs.
export const PARITY_PATHS = [
  'browser-engine/src/wasmParity',
  'browser-engine/wasm-parity',
  'browser-engine/tools/wasm-parity.ts',
  'browser-engine/tools/wasm-ai-replay.ts',
  'browser-engine/tools/wasm-engine-node.ts',
  'client/src/engine/generated/messages.json',
  'e2e/fixtures',
  'client/public/challenges',
  'bun.lock',
]
// The cached output: what the release step reads from the engine build, and the brotli encodings the release
// step made of it, kept by content so a restored engine is not encoded again.
export const CACHED_PATHS = [
  'browser-engine/build/wasm/engine-wasm.wasm.gz',
  'browser-engine/build/wasm/engine-wasm-runtime.js',
  'browser-engine/build/release-brotli',
  'client/public/browser-engine/catalog',
]
export const MANIFEST = 'browser-engine/build/engine-cache.json'
export const VERDICT = 'browser-engine/build/wasm-parity-verdict.json'

const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function assertClean(root, paths) {
  const dirty = run('git', ['status', '--porcelain', '--', ...paths], root).trim()
  if (dirty) {
    throw new Error(`Engine inputs differ from HEAD:\n${dirty}`)
  }
}

function gitInputs(root, paths, clean) {
  if (clean) {
    assertClean(root, paths)
  }
  return paths.map((path) => [path, run('git', ['rev-parse', `HEAD:${path}`], root).trim()])
}

export function engineBuildTree(root, clean) {
  const tree = 'browser-engine'
  if (clean) {
    assertClean(root, [tree, ...ENGINE_TREE_EXCLUSIONS.map((path) => `:(exclude)${path}`)])
  }
  const entries = run('git', ['ls-tree', '-rz', 'HEAD', '--', tree], root)
    .split('\0')
    .filter((entry) => {
      if (!entry) {
        return false
      }
      const path = entry.slice(entry.indexOf('\t') + 1)
      return !ENGINE_TREE_EXCLUSIONS.some((excluded) => path.startsWith(`${excluded}/`))
    })
  if (!entries.length) {
    throw new Error(`No Gradle build inputs under ${tree}`)
  }
  return [tree, digest(entries, 32)]
}

/**
 * Every engine input, in a fixed order: [name, value]. Throws when one cannot be read or, with `clean`,
 * when a committed input differs from HEAD.
 */
export function engineInputs(root, env = process.env, { clean = true } = {}) {
  // The Forge pin is read from the Leyline checkout, which must be the pinned commit.
  const leyline = run('git', ['rev-parse', 'HEAD:leyline'], root).trim()
  if (run('git', ['rev-parse', 'HEAD'], join(root, 'leyline')).trim() !== leyline) {
    throw new Error(`The leyline checkout is not the pinned ${leyline}`)
  }
  return [
    ['leyline', leyline],
    ['forge', run('git', ['rev-parse', 'HEAD:forge'], join(root, 'leyline')).trim()],
    engineBuildTree(root, clean),
    ...gitInputs(root, ENGINE_PATHS, clean),
    ['jdk', jdk()],
    ['python', run('python3', ['--version'], root).trim()],
    ['platform', `${process.platform}-${process.arch}`],
    ['command', required(env, 'ENGINE_BUILD')],
  ]
}

/** The parity gate's inputs beyond the engine's. */
export function parityInputs(root, env = process.env, { clean = true } = {}) {
  return [
    ...gitInputs(root, PARITY_PATHS, clean),
    ['node', process.version],
    ['command', required(env, 'PARITY_COMMAND')],
  ]
}

function required(env, name) {
  if (!env[name]) {
    throw new Error(`${name} is not set`)
  }
  return env[name]
}

const digest = (inputs, length) =>
  createHash('sha256').update(JSON.stringify(inputs)).digest('hex').slice(0, length)

export const engineKey = (inputs) => `browser-engine-v1-${digest(inputs, 32)}`
export const parityKey = (engine, inputs) => `${engine}-parity-${digest(inputs, 16)}`

// The JDK that compiles the module: TeaVM compiles JDK classes its class library lacks from it.
function jdk() {
  const { stderr, status } = spawnSync('java', ['-XshowSettings:properties', '-version'], {
    encoding: 'utf8',
  })
  const property = (name) => new RegExp(`^\\s*${name} = (.+)$`, 'm').exec(stderr)?.[1]
  const [vendor, version] = [property('java.vendor'), property('java.runtime.version')]
  if (status !== 0 || !vendor || !version) {
    throw new Error('Cannot read the JDK version')
  }
  return `${vendor} ${version}`
}

function files(root, path) {
  const full = join(root, path)
  if (!existsSync(full)) {
    return [[path, null]]
  }
  if (!statSync(full).isDirectory()) {
    const bytes = readFileSync(full)
    return [
      [path, { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }],
    ]
  }
  return readdirSync(full)
    .sort()
    .flatMap((name) => files(root, `${path}/${name}`))
}

const inventory = (root) => Object.fromEntries(CACHED_PATHS.flatMap((path) => files(root, path)))

/** Writes the manifest stored with a cache entry: its key and every cached file's size and hash. */
export function seal(root, key) {
  const entries = inventory(root)
  const missing = Object.keys(entries).filter((path) => !entries[path])
  if (missing.length) {
    throw new Error(`Engine build output missing: ${missing.join(', ')}`)
  }
  writeFileSync(join(root, MANIFEST), JSON.stringify({ schema: 1, key, files: entries }) + '\n')
}

/** Throws unless the restored entry is exactly what its manifest records under this key. */
export function verify(root, key) {
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST), 'utf8'))
  if (manifest.schema !== 1 || manifest.key !== key) {
    throw new Error(`Restored engine was stored under ${manifest.key}, not ${key}`)
  }
  const actual = inventory(root)
  const paths = new Set([...Object.keys(actual), ...Object.keys(manifest.files)])
  const bad = [...paths].filter(
    (path) => JSON.stringify(actual[path] ?? null) !== JSON.stringify(manifest.files[path] ?? null),
  )
  if (bad.length) {
    throw new Error(`Restored engine differs from its manifest: ${bad.join(', ')}`)
  }
}

/** Removes everything a restore may have written, so the full build starts from nothing. */
export function discard(root) {
  for (const path of [...CACHED_PATHS, MANIFEST]) {
    rmSync(join(root, path), { recursive: true, force: true })
  }
}

/** Records a passing verdict; callers write it only after the gate passed. */
export function writeVerdict(root, key, env = process.env) {
  writeFileSync(
    join(root, VERDICT),
    JSON.stringify({ schema: 1, key, verdict: 'pass', run: env.GITHUB_RUN_ID ?? 'local' }) + '\n',
  )
}

/** The stored verdict's run when it is a pass under this key; otherwise null. */
export function reusableVerdict(root, key) {
  try {
    const verdict = JSON.parse(readFileSync(join(root, VERDICT), 'utf8'))
    return verdict.schema === 1 && verdict.key === key && verdict.verdict === 'pass'
      ? verdict.run
      : null
  } catch {
    return null
  }
}

function summary(title, key, inputs) {
  if (!process.env.GITHUB_STEP_SUMMARY) {
    return
  }
  const rows = inputs.map(([name, value]) => `| ${name} | \`${String(value).split('\n')[0]}\` |`)
  writeFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [`### ${title}: \`${key}\``, '', '| input | value |', '| --- | --- |', ...rows, ''].join('\n') +
      '\n',
    { flag: 'a' },
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.cwd()
  const [action, arg] = process.argv.slice(2)
  if (action === 'key' && (arg === 'engine' || arg === 'parity')) {
    const engine = engineInputs(root)
    let key = engineKey(engine)
    summary('Engine cache key', key, engine)
    if (arg === 'parity') {
      const parity = parityInputs(root)
      key = parityKey(key, parity)
      summary('Wasm parity verdict key', key, parity)
    }
    console.log(`key=${key}`)
  } else if (action === 'seal' && arg) {
    seal(root, arg)
  } else if (action === 'verify' && arg) {
    try {
      verify(root, arg)
      console.log(`Restored engine matches ${arg}`)
    } catch (error) {
      discard(root)
      console.log(`::warning::${error.message.split('\n')[0]}; building the engine`)
      process.exit(1)
    }
  } else if (action === 'verdict-write' && arg) {
    writeVerdict(root, arg)
  } else if (action === 'verdict-check' && arg) {
    const source = reusableVerdict(root, arg)
    if (!source) {
      process.exit(1)
    }
    console.log(`reused verdict from ${arg} (run ${source})`)
  } else {
    throw new Error(
      'usage: engine-cache.mjs key engine|parity | seal|verify|verdict-write|verdict-check KEY',
    )
  }
}
