/**
 * Records the Forge Web demo reel: real games on the real browser engine, played at a human
 * pace, one mp4 per viewport (desktop 1440x900, phone 390x844 with touch).
 *
 *   bun run reel --worktree ../forge-web--my-branch --label after
 *
 * Flags
 *   --worktree <dir>   The checkout whose app is filmed (its client/src/, server/ and leyline pin).
 *                      Default: the worktree this script lives in. The scenes, helpers and
 *                      puzzles always come from the worktree that holds this script.
 *   --label <name>     Output folder name: test-results/demo-reel/<label>/. Default: the
 *                      filmed worktree's branch name.
 *   --viewports <list> desktop,phone (default both).
 *   --scenes <ids>     Comma list of scene ids (see e2e/demo/reel.spec.ts); default all.
 *   --show-art         Film card art. Default: Board options > Hide card art on, so a clip
 *                      can be attached to a pull request as it is.
 *   --assets <dir>     Built browser-engine assets to copy into the filmed worktree when it has
 *                      none (see below). Default: <main checkout>/client/public/browser-engine.
 *   --keep-failed      (default) a scene that stops half way stays in the reel with an
 *                      on-screen "blocked" caption; --drop-failed leaves it out.
 *   --no-lock          Do not take /tmp/forge-web-proof.lock (one browser proof at a time).
 *
 * Pointing it at another worktree. The filmed worktree needs `bun install` done (`just ws
 * <branch>` does it) and the engine assets in <worktree>/client/public/browser-engine (git-ignored).
 * Neither the engine build nor Gradle is needed: the Wasm release is a plain directory, and
 * the app only reads it over HTTP. If the directory is missing, this script clones it from
 * --assets (copy-on-write `cp -c`, 123 MB, instant on APFS) before starting. To do that by
 * hand:
 *
 *   cp -cR <main checkout>/client/public/browser-engine <worktree>/client/public/
 *
 * (a symlink also works but ties that worktree to the main checkout's assets). Rebuild the assets
 * with `bun run browser:assets` when the engine or Leyline pin changes.
 *
 * Ports. Two free ports are taken from the OS at start (never 5173, 15105, 18080, 16106):
 * the product server and Vite, both on 127.0.0.1, with a throwaway state directory. Playwright
 * starts no server of its own. Chromium runs headed; a viewport at a time, so keep the screen
 * unlocked. The run holds /tmp/forge-web-proof.lock and waits for it to clear.
 *
 * Output (test-results/demo-reel/<label>/): desktop.mp4, phone.mp4 (H.264, 30 fps, scenes in
 * order, a lower-third caption burned into each), scenes/<viewport>/NN-id.mp4 per scene, and
 * manifest.json with durations, scene status and the failure text of a scene that stopped.
 * Captions are drawn into the page by the reel (ffmpeg here has no drawtext); the pointer
 * (desktop) and tap ripple (phone) are drawn the same way, so the clip shows what the viewer
 * must see.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { stripVTControlCharacters } from 'node:util'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const REEL_ROOT = resolve(import.meta.dir, '..', '..')
const LOCK = '/tmp/forge-web-proof.lock'

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const flag = (name: string) => process.argv.includes(`--${name}`)
const expandHome = (path: string) => (path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)

const worktree = resolve(expandHome(arg('worktree') ?? REEL_ROOT))
const branch = spawnSync('git', ['-C', worktree, 'branch', '--show-current'], {
  encoding: 'utf8',
}).stdout.trim()
const label = arg('label') ?? (branch || 'reel')
const viewports = (arg('viewports') ?? 'desktop,phone').split(',').filter(Boolean)
const scenes = arg('scenes')
const dropFailed = flag('drop-failed')
const out = join(REEL_ROOT, 'test-results', 'demo-reel', label)

function run(cmd: string, args: string[], cwd = REEL_ROOT): void {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (${result.status})`)
  }
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => done(port))
    })
    server.on('error', fail)
  })
}

async function waitFor(url: string, ms: number): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) {
        return
      }
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`${url} did not come up`)
}

function mainCheckout(): string {
  const listing = spawnSync('git', ['-C', worktree, 'worktree', 'list', '--porcelain'], {
    encoding: 'utf8',
  }).stdout
  return listing.split('\n')[0]!.replace(/^worktree /, '')
}

// The two revisions in a comparison can have different Vite roots.
function engineAssets(checkout: string): string {
  const client = join(checkout, 'client')
  const root = existsSync(join(client, 'index.html')) ? client : checkout
  return join(root, 'public', 'browser-engine')
}

// ---- preflight ---------------------------------------------------------------------------
if (!existsSync(join(worktree, 'node_modules'))) {
  throw new Error(
    `${worktree} has no node_modules: run \`bun install\` there (or create it with \`just ws\`)`,
  )
}
const assets = engineAssets(worktree)
if (!existsSync(join(assets, 'release.json'))) {
  const source = resolve(expandHome(arg('assets') ?? engineAssets(mainCheckout())))
  if (!existsSync(join(source, 'release.json'))) {
    throw new Error(`No browser-engine assets in ${assets} or ${source}; pass --assets <dir>`)
  }
  console.log(`copying engine assets ${source} -> ${assets}`)
  mkdirSync(dirname(assets), { recursive: true })
  // `cp -c` clones on APFS; fall back to a plain recursive copy elsewhere.
  if (spawnSync('cp', ['-cR', source, assets]).status !== 0) {
    cpSync(source, assets, { recursive: true })
  }
}
const release = JSON.parse(readFileSync(join(assets, 'release.json'), 'utf8')) as {
  assets?: { path: string }[]
}
if (!release.assets?.some((asset) => asset.path.startsWith('wasm/'))) {
  throw new Error(`${assets}/release.json has no Wasm runtime entry (see the script header)`)
}

// ---- lock --------------------------------------------------------------------------------
let locked = false
if (!flag('no-lock')) {
  for (;;) {
    try {
      mkdirSync(LOCK)
      locked = true
      break
    } catch {
      console.log('waiting for /tmp/forge-web-proof.lock ...')
      await new Promise((r) => setTimeout(r, 60_000))
    }
  }
}

const children: ChildProcess[] = []
const state = mkdtempSync(join(tmpdir(), 'demo-reel-state-'))
function cleanup(): void {
  for (const child of children) {
    child.kill('SIGTERM')
  }
  rmSync(state, { recursive: true, force: true })
  // Cleanup runs on exit and on signals; release the lock once.
  if (locked) {
    locked = false
    rmdirSync(LOCK)
    locked = false
  }
}
process.on('exit', cleanup)
process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))

try {
  // ---- servers (cwd = filmed worktree) ---------------------------------------------------
  const backend = await freePort()
  const frontend = await freePort()
  const env = { ...process.env }
  // Bun's `node` shim breaks Vite and Playwright's loader; use real Node ahead of it.
  env['PATH'] = (env['PATH'] ?? '')
    .split(':')
    .filter((entry) => !entry.includes('/bun-node-'))
    .join(':')
  children.push(
    spawn('bun', ['server/main.ts'], {
      cwd: worktree,
      stdio: 'ignore',
      env: {
        ...env,
        LEYLINE_WEB_PORT: String(backend),
        LEYLINE_WEB_LOGIN_CODE: '123456',
        LEYLINE_WEB_ALLOW_FIXED_LOGIN_CODE: 'true',
        LEYLINE_WEB_RATE_LIMIT_ENABLED: 'false',
        LEYLINE_WEB_AUTH_SECRET: `demo-reel-${process.pid}-0123456789abcdef0123456789`,
        LEYLINE_PATHS_STATE: state,
      },
    }),
    spawn(
      'node',
      [
        'node_modules/vite/bin/vite.js',
        '--host',
        '127.0.0.1',
        '--port',
        String(frontend),
        '--strictPort',
      ],
      {
        cwd: worktree,
        stdio: 'ignore',
        env: { ...env, LEYLINE_WEBDOOR_URL: `http://127.0.0.1:${backend}` },
      },
    ),
  )
  await waitFor(`http://127.0.0.1:${backend}/api/health`, 60_000)
  await waitFor(`http://127.0.0.1:${frontend}/`, 60_000)
  console.log(`filming ${worktree} (${branch}) on :${frontend} (api :${backend}) as "${label}"`)

  // ---- record ----------------------------------------------------------------------------
  const raw = join(out, '.raw')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(raw, { recursive: true })
  for (const viewport of viewports) {
    spawnSync(
      'node',
      ['node_modules/@playwright/test/cli.js', 'test', '-c', 'e2e/demo/reel.config.ts'],
      {
        cwd: REEL_ROOT,
        stdio: 'inherit',
        env: {
          ...env,
          REEL_BASE_URL: `http://127.0.0.1:${frontend}`,
          REEL_PROFILE: viewport,
          REEL_OUT: raw,
          REEL_PW_OUTPUT: join(raw, '.pw'),
          ...(scenes ? { REEL_SCENES: scenes } : {}),
          ...(flag('show-art') ? { REEL_SHOW_ART: '1' } : {}),
        },
      },
    )
  }

  // ---- post-process ----------------------------------------------------------------------
  type Sidecar = {
    id: string
    title: string
    profile: string
    startMs: number | null
    endMs: number | null
    captions: { atMs: number; text: string }[]
    failed: string | null
  }
  const manifest: Record<string, unknown> = { label, worktree, branch, viewports: {} }
  for (const viewport of viewports) {
    const dir = join(raw, viewport)
    if (!existsSync(dir)) {
      continue
    }
    const size = viewport === 'phone' ? '780:1688' : '1440:900'
    const sceneDir = join(out, 'scenes', viewport)
    mkdirSync(sceneDir, { recursive: true })
    // A scene that failed before its first frame has no clip (file null) but stays listed.
    const clips: { file: string | null; sidecar: Sidecar; seconds: number }[] = []
    for (const meta of readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()) {
      const sidecar = JSON.parse(readFileSync(join(dir, meta), 'utf8')) as Sidecar
      if (sidecar.failed && dropFailed) {
        continue
      }
      if (sidecar.startMs === null) {
        clips.push({ file: null, sidecar, seconds: 0 })
        continue
      }
      const base = meta.replace(/\.json$/, '')
      const file = join(sceneDir, `${base}.mp4`)
      const start = Math.max(0, sidecar.startMs / 1000 - 0.2)
      const length = sidecar.endMs ? (sidecar.endMs - sidecar.startMs) / 1000 + 0.4 : undefined
      run('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-ss',
        start.toFixed(2),
        '-i',
        join(dir, `${base}.webm`),
        ...(length ? ['-t', length.toFixed(2)] : []),
        '-vf',
        `scale=${size}:flags=lanczos,fps=30,format=yuv420p`,
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '20',
        '-r',
        '30',
        '-an',
        '-movflags',
        '+faststart',
        file,
      ])
      const probe = spawnSync(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
        { encoding: 'utf8' },
      )
      clips.push({ file, sidecar, seconds: Number(probe.stdout.trim()) })
    }
    const files = clips.flatMap((c) => (c.file ? [c.file] : []))
    const reel = files.length > 0 ? join(out, `${viewport}.mp4`) : null
    if (reel) {
      const list = join(raw, `${viewport}.txt`)
      writeFileSync(list, files.map((f) => `file '${f}'`).join('\n'))
      run('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        list,
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        reel,
      ])
    }
    const total = clips.reduce((sum, c) => sum + c.seconds, 0)
    let at = 0
    ;(manifest['viewports'] as Record<string, unknown>)[viewport] = {
      file: reel,
      seconds: Math.round(total * 10) / 10,
      scenes: clips.map((c) => {
        const entry = {
          id: c.sidecar.id,
          title: c.sidecar.title,
          startsAt: Math.round(at * 10) / 10,
          seconds: Math.round(c.seconds * 10) / 10,
          status: c.sidecar.failed ? 'blocked' : 'played',
          captions: c.sidecar.captions.map((x) => x.text),
          // Playwright colours its messages; the manifest keeps plain text.
          failure: c.sidecar.failed
            ? stripVTControlCharacters(c.sidecar.failed).split('\n')[0]
            : null,
        }
        at += c.seconds
        return entry
      }),
    }
    console.log(
      `${reel ?? `${viewport}: no clip`}: ${total.toFixed(1)} s, ${files.length} of ${clips.length} scenes filmed${total > 180 ? ' (OVER 3 MINUTES)' : ''}`,
    )
  }
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2))
} finally {
  cleanup()
}
