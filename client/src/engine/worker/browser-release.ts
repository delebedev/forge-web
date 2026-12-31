import {
  selectEngineRuntime,
  type EngineRuntimeEntry,
  type EngineRuntimeSelection,
} from './browser-runtime'
import { assetMatches } from './release-asset'

export type BrowserReleaseAsset = {
  path: string
  url: string
  bytes: number
  sha256: string
  contentBytes?: number
  contentSha256?: string
}

/**
 * Schema 2. `runtimes.wasm` names the worker and its startup set; the top-level `startupAssets`
 * repeats that set, which the schema requires.
 */
export type BrowserRelease = {
  schemaVersion: 2
  releaseId: string
  fixedLibraryPickDestinations?: true
  assets: BrowserReleaseAsset[]
  startupAssets: string[]
  runtimes?: { wasm?: EngineRuntimeEntry }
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

/** Keeps a valid Wasm entry and drops any other; a malformed one is treated as absent. */
function knownRuntimes(value: unknown): BrowserRelease['runtimes'] {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const wasm = (value as Record<string, unknown>)['wasm']
  return validRuntimeEntry(wasm) ? { wasm } : {}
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

/**
 * The files of an earlier release's engine, by its id; null once the site no longer has all that a
 * start needs. Throws when it cannot find out.
 */
export async function getEarlierRelease(releaseId: string): Promise<BrowserRelease | null> {
  if (!/^[0-9a-f]{64}$/.test(releaseId)) {
    return null
  }
  const ask = async (url: string, method: 'GET' | 'HEAD') => {
    const response = await fetch(url, { method, cache: 'no-store' })
    if (!response.ok && response.status !== 404) {
      throw new Error(`Earlier engine lookup failed (${response.status})`)
    }
    return response
  }
  const response = await ask(`/browser-engine/releases/${releaseId}.json`, 'GET')
  // Outside the catch: a connection lost here says nothing about the files.
  const body = response.ok ? await response.text() : ''
  let release: unknown = null
  try {
    release = JSON.parse(body)
  } catch {
    // A host may answer a missing file with its start page.
  }
  if (!validRelease(release) || release.releaseId !== releaseId) {
    return null
  }
  const runtimes = knownRuntimes(release.runtimes)
  const entry = runtimes?.wasm
  const needed = entry
    ? release.assets.filter(({ path }) => [entry.worker, ...entry.startupAssets].includes(path))
    : []
  const present = await Promise.all(needed.map(async ({ url }) => (await ask(url, 'HEAD')).ok))
  return needed.length > 0 && present.every(Boolean) ? { ...release, runtimes } : null
}

async function fetchVerified(asset: BrowserReleaseAsset, signal: AbortSignal): Promise<number> {
  const response = await fetch(asset.url, { signal })
  if (!response.ok) {
    throw new Error(`Asset download failed: ${asset.path} (${response.status})`)
  }
  const bytes = await response.arrayBuffer()
  if (!(await assetMatches(asset, bytes))) {
    throw new Error(`Release asset mismatch: ${asset.path}`)
  }
  return bytes.byteLength
}

/**
 * Downloads one release file and checks it against the manifest; a `.br` asset
 * arrives decoded by HTTP and is checked as its content.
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
  if (!(await assetMatches(asset, bytes))) {
    throw new Error(`Release asset mismatch: ${path}. Refresh and retry.`)
  }
  return new Uint8Array(bytes)
}

export function browserWarmupState(): BrowserWarmup {
  return warmup
}

/** Downloads the startup set the next engine needs. */
export function warmBrowserRelease(
  signal: AbortSignal,
  select: (release: BrowserRelease) => EngineRuntimeSelection | null = selectEngineRuntime,
): Promise<BrowserWarmup> {
  if (warmupPromise) {
    return warmupPromise
  }
  const started = performance.now()
  let transferred = 0
  warmupPromise = getBrowserRelease()
    .then(async (release) => {
      const byPath = new Map(release.assets.map((asset) => [asset.path, asset]))
      const selection = select(release)
      if (!selection) {
        throw new Error('Release has no Wasm runtime')
      }
      const pending = selection.entry.startupAssets.map((path) => {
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
