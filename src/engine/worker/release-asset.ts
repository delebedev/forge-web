import type { BrowserReleaseAsset } from './browser-release'

/** Release asset checks shared by the page and the engine worker. */

export async function sha256Hex(bytes: BufferSource): Promise<string> {
  const value = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Which form of the asset `bytes` is: as stored, or inflated by a server that sent a `.gz`
 * asset with `Content-Encoding: gzip`; null when it is neither.
 */
export async function assetForm(
  asset: BrowserReleaseAsset,
  bytes: BufferSource,
): Promise<'stored' | 'inflated' | null> {
  return bodyForm(asset, bytes.byteLength, await sha256Hex(bytes))
}

/** `assetForm` for a body known by its size and hash; the production smoke judges objects with it. */
export function bodyForm(
  asset: BrowserReleaseAsset,
  byteLength: number,
  sha256: string,
): 'stored' | 'inflated' | null {
  if (byteLength === asset.bytes && sha256 === asset.sha256) {
    return 'stored'
  }
  return asset.path.endsWith('.gz') &&
    byteLength === asset.contentBytes &&
    sha256 === asset.contentSha256
    ? 'inflated'
    : null
}

/**
 * Inflates gzip bytes into one buffer of the manifest's inflated size, so a large asset never
 * exists as a list of chunks and a second whole copy at once.
 */
export async function inflate(bytes: BufferSource, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const inflated = new Uint8Array(size)
  let offset = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    if (offset + value.byteLength > size) {
      throw new Error('larger than the release says')
    }
    inflated.set(value, offset)
    offset += value.byteLength
  }
  if (offset !== size) {
    throw new Error('smaller than the release says')
  }
  return inflated
}
