import {
  engineRuntimePolicy,
  type EngineRuntime,
  type EngineRuntimeEntry,
  type EngineRuntimePolicy,
} from './browser-runtime'

export type BrowserReleaseAsset = {
  path: string
  url: string
  bytes: number
  sha256: string
  contentBytes?: number
  contentSha256?: string
}

/**
 * Schema 2. `startupAssets` is the CheerpJ startup set, which tabs predating `runtimes` still read;
 * `runtimes` names each runtime's worker and startup set and may omit `wasm`.
 */
export type BrowserRelease = {
  schemaVersion: 2
  releaseId: string
  assets: BrowserReleaseAsset[]
  startupAssets: string[]
  runtimes?: Partial<Record<EngineRuntime, EngineRuntimeEntry>>
}

export type BrowserWarmup = {
  status: 'none' | 'partial' | 'complete' | 'failed'
  bytes: number
  durationMs: number
}

function validRuntimeEntry(value: unknown): value is EngineRuntimeEntry {
  if (!value || typeof value !== 'object') {
    return false
  }
  const entry = value as Partial<EngineRuntimeEntry>
  return (
    typeof entry.worker === 'string' &&
    Array.isArray(entry.startupAssets) &&
    entry.startupAssets.every((path) => typeof path === 'string')
  )
}

/** Keeps the runtime entries this client understands; a malformed one is treated as absent. */
function knownRuntimes(value: unknown): BrowserRelease['runtimes'] {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const entries = value as Record<string, unknown>
  const runtimes: NonNullable<BrowserRelease['runtimes']> = {}
  for (const runtime of ['cheerpj', 'wasm'] as const) {
    if (validRuntimeEntry(entries[runtime])) {
      runtimes[runtime] = entries[runtime]
    }
  }
  return runtimes
}

let releasePromise: Promise<BrowserRelease> | null = null
let warmupPromise: Promise<BrowserWarmup> | null = null
let warmup: BrowserWarmup = { status: 'none', bytes: 0, durationMs: 0 }

function validRelease(value: unknown): value is BrowserRelease {
  if (!value || typeof value !== 'object') {
    return false
  }
  const release = value as Partial<BrowserRelease>
  return (
    release.schemaVersion === 2 &&
    typeof release.releaseId === 'string' &&
    Array.isArray(release.assets) &&
    Array.isArray(release.startupAssets) &&
    release.assets.every(
      (asset) =>
        asset &&
        typeof asset.path === 'string' &&
        typeof asset.url === 'string' &&
        asset.url.startsWith('/browser-engine/objects/') &&
        Number.isSafeInteger(asset.bytes) &&
        typeof asset.sha256 === 'string',
    )
  )
}

export function getBrowserRelease(): Promise<BrowserRelease> {
  releasePromise ??= fetch('/browser-engine/release.json', { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Release manifest download failed (${response.status})`)
      }
      const release: unknown = await response.json()
      if (!validRelease(release)) {
        throw new Error('Release manifest is incompatible. Refresh and retry.')
      }
      return { ...release, runtimes: knownRuntimes(release.runtimes) }
    })
    .catch((error: unknown) => {
      releasePromise = null
      throw error
    })
  return releasePromise
}

async function digest(bytes: ArrayBuffer): Promise<string> {
  const value = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Which form of the asset `bytes` is: as stored, or inflated by a server that sent a `.gz`
 * asset with `Content-Encoding: gzip`; null when it is neither.
 */
async function matchedForm(
  asset: BrowserReleaseAsset,
  bytes: ArrayBuffer,
): Promise<'stored' | 'inflated' | null> {
  const actual = await digest(bytes)
  if (bytes.byteLength === asset.bytes && actual === asset.sha256) {
    return 'stored'
  }
  return bytes.byteLength === asset.contentBytes && actual === asset.contentSha256
    ? 'inflated'
    : null
}

async function fetchVerified(asset: BrowserReleaseAsset, signal: AbortSignal): Promise<number> {
  const response = await fetch(asset.url, { signal })
  if (!response.ok) {
    throw new Error(`Asset download failed: ${asset.path} (${response.status})`)
  }
  const bytes = await response.arrayBuffer()
  if (!(await matchedForm(asset, bytes))) {
    throw new Error(`Release asset mismatch: ${asset.path}`)
  }
  return bytes.byteLength
}

/**
 * Downloads one release file and checks it against the manifest. A gzip asset may
 * arrive as stored or already decoded by HTTP; both forms are checked and the
 * decoded bytes are returned.
 */
export async function releaseAssetBytes(path: string): Promise<Uint8Array> {
  const asset = (await getBrowserRelease()).assets.find((candidate) => candidate.path === path)
  if (!asset) {
    throw new Error(`Release asset is missing: ${path}`)
  }
  const response = await fetch(asset.url)
  if (!response.ok) {
    throw new Error(`Asset download failed: ${path} (${response.status})`)
  }
  const bytes = await response.arrayBuffer()
  const form = await matchedForm(asset, bytes)
  if (form === 'stored' && path.endsWith('.gz')) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  }
  if (form) {
    return new Uint8Array(bytes)
  }
  throw new Error(`Release asset mismatch: ${path}. Refresh and retry.`)
}

/** The lobby warmup while it is still downloading, so the worker can count it as activity. */
export function browserWarmupInProgress(): Promise<unknown> | null {
  return warmupPromise && warmup.status === 'none' ? warmupPromise : null
}

export function browserWarmupState(): BrowserWarmup {
  return warmup
}

/** Downloads the startup set of the runtime the next engine would select. */
export function warmBrowserRelease(
  signal: AbortSignal,
  runtimes: Pick<EngineRuntimePolicy, 'select'> = engineRuntimePolicy,
): Promise<BrowserWarmup> {
  if (warmupPromise) {
    return warmupPromise
  }
  const started = performance.now()
  let transferred = 0
  warmupPromise = getBrowserRelease()
    .then(async (release) => {
      const byPath = new Map(release.assets.map((asset) => [asset.path, asset]))
      const pending = runtimes.select(release).entry.startupAssets.map((path) => {
        const asset = byPath.get(path)
        if (!asset) {
          throw new Error(`Release asset is missing: ${path}`)
        }
        return asset
      })
      let next = 0
      const download = async () => {
        while (next < pending.length) {
          // Not `transferred += await …`: that reads the total before the download, so
          // concurrent downloads would overwrite each other's bytes.
          const bytes = await fetchVerified(pending[next++]!, signal)
          transferred += bytes
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, pending.length) }, download))
      return {
        status: 'complete' as const,
        bytes: transferred,
        durationMs: Math.round(performance.now() - started),
      }
    })
    .catch((error: unknown) => {
      warmup = {
        status: signal.aborted ? 'partial' : 'failed',
        bytes: transferred,
        durationMs: Math.round(performance.now() - started),
      }
      warmupPromise = null
      throw error
    })
    .then((result) => (warmup = result))
  return warmupPromise
}

/** Forgets the cached manifest and warmup so a test can load another release. */
export function resetBrowserReleaseForTest(): void {
  releasePromise = null
  warmupPromise = null
  warmup = { status: 'none', bytes: 0, durationMs: 0 }
}
