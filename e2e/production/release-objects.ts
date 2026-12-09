/**
 * The edge contract a release's engine objects must meet for the browser loader to start a game,
 * checked against what a real browser received from the deployed site.
 *
 * The loader reads each object with `fetch`, so it sees the body after HTTP content decoding.
 * - A `.br` object must arrive with `Content-Encoding` that the browser decodes into the
 *   manifest's `contentBytes`/`contentSha256`; the stored brotli bytes mean the edge sent it
 *   without the header, and the worker refuses them.
 * - A `.gz` object may arrive as stored (`bytes`/`sha256`, the worker inflates it) or already
 *   inflated by HTTP (`contentBytes`/`contentSha256`).
 * - Any other object must arrive as stored.
 */

export type ReleaseObject = {
  path: string
  url: string
  bytes: number
  sha256: string
  contentBytes?: number
  contentSha256?: string
}

export type ReleaseManifest = {
  schemaVersion: number
  releaseId: string
  frontendCommit?: string
  assets: ReleaseObject[]
  startupAssets: string[]
  runtimes?: { wasm?: { worker: string; startupAssets: string[]; module?: string } }
}

/** One object as the browser received it: status, headers, and the decoded body's size and hash. */
export type ObservedObject = {
  status: number
  contentEncoding: string | null
  bytes: number
  sha256: string
}

/** The objects the browser loader downloads before the board: the Wasm runtime's startup set. */
export function startupObjects(release: ReleaseManifest): ReleaseObject[] {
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
export function objectProblem(asset: ReleaseObject, observed: ObservedObject): string | null {
  if (observed.status !== 200) {
    return `${asset.path}: HTTP ${observed.status} from ${asset.url}`
  }
  const stored = observed.bytes === asset.bytes && observed.sha256 === asset.sha256
  const decoded =
    asset.contentSha256 !== undefined &&
    observed.bytes === asset.contentBytes &&
    observed.sha256 === asset.contentSha256
  if (asset.path.endsWith('.br')) {
    if (decoded) {
      return null
    }
    return stored
      ? `${asset.path}: the edge served the stored brotli bytes without Content-Encoding: br (${describe(observed)}); the loader needs the browser to decode it`
      : `${asset.path}: decoded body does not match the manifest's contentSha256 ${asset.contentSha256} (${describe(observed)})`
  }
  if (stored || (asset.path.endsWith('.gz') && decoded)) {
    return null
  }
  return `${asset.path}: body does not match the manifest's sha256 ${asset.sha256}${asset.contentSha256 ? ` or contentSha256 ${asset.contentSha256}` : ''} (${describe(observed)})`
}

/** Statuses worth one more try: an edge or origin that was briefly unreachable. */
export const TRANSIENT_STATUSES = [502, 503, 504, 520, 521, 522, 523, 524]
