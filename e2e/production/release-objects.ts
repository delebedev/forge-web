/**
 * Checks a release's engine objects as a real browser received them from the deployed site,
 * with the loader's own rule (`bodyForm`): the body after HTTP content decoding must be a form
 * of the object the loader accepts. A brotli object is usable only decoded, so its stored bytes
 * mean the edge sent it without `Content-Encoding: br`.
 */
import type {
  BrowserRelease,
  BrowserReleaseAsset,
} from '../../client/src/engine/worker/browser-release'
import { bodyForm } from '../../client/src/engine/worker/release-asset'

export type ReleaseManifest = BrowserRelease & { frontendCommit?: string }

/** One object as the browser received it: status, headers, and the decoded body's size and hash. */
export type ObservedObject = {
  status: number
  contentEncoding: string | null
  bytes: number
  sha256: string
}

/** The objects the browser loader downloads before the board: the Wasm runtime's startup set. */
export function startupObjects(release: ReleaseManifest): BrowserReleaseAsset[] {
  if (release.schemaVersion !== 2) {
    throw new Error(`release.json has schemaVersion ${release.schemaVersion}, expected 2`)
  }
  const wasm = release.runtimes?.wasm
  if (!wasm) {
    throw new Error('release.json has no runtimes.wasm entry')
  }
  const byPath = new Map(release.assets.map((asset) => [asset.path, asset]))
  return wasm.startupAssets.map((path) => {
    const asset = byPath.get(path)
    if (!asset) {
      throw new Error(`release.json lists startup asset ${path} without an asset entry`)
    }
    return asset
  })
}

function describe(observed: ObservedObject): string {
  return `${observed.bytes} bytes, sha256 ${observed.sha256}, content-encoding ${observed.contentEncoding ?? 'none'}`
}

/** Why the loader would refuse `observed` for `asset`, or null when it accepts it. */
export function objectProblem(asset: BrowserReleaseAsset, observed: ObservedObject): string | null {
  if (observed.status !== 200) {
    return `${asset.path}: HTTP ${observed.status} from ${asset.url}`
  }
  const form = bodyForm(asset, observed.bytes, observed.sha256)
  if (form === 'undecoded') {
    return `${asset.path}: the edge served the stored brotli bytes without Content-Encoding: br (${describe(observed)}); the loader needs the browser to decode it`
  }
  if (form === 'stored' || form === 'decoded') {
    return null
  }
  return `${asset.path}: the loader accepts neither this body nor its stored form (${asset.bytes} bytes, sha256 ${asset.sha256})${asset.contentSha256 ? ` nor its content (${asset.contentBytes} bytes, sha256 ${asset.contentSha256})` : ''}; got ${describe(observed)}`
}

/** Statuses worth one more try: an edge or origin that was briefly unreachable. */
export const TRANSIENT_STATUSES = [502, 503, 504, 520, 521, 522, 523, 524]
