import type { BrowserReleaseAsset } from './browser-release'

/** Release asset checks shared by the page, the engine worker and the production smoke. */

export async function sha256Hex(bytes: BufferSource): Promise<string> {
  const value = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Whether `bytes` are the asset the manifest describes: as stored or, for a `.br` asset, as its
 * content, which the browser decoded from `Content-Encoding: br`. A `.br` asset is usable only
 * decoded, so its stored form throws.
 */
export async function assetMatches(
  asset: BrowserReleaseAsset,
  bytes: BufferSource,
): Promise<boolean> {
  const form = bodyForm(asset, bytes.byteLength, await sha256Hex(bytes))
  if (form === 'undecoded') {
    throw new Error(`Release asset arrived without Content-Encoding: br: ${asset.path}`)
  }
  return form !== null
}

/**
 * Which form of the asset a body known by its size and hash is: as stored, the content the
 * browser decoded from a `.br` asset, or a `.br` asset's stored bytes the browser did not decode
 * (`undecoded`, unusable); null when it is none of them. The production smoke judges objects
 * with it.
 */
export function bodyForm(
  asset: BrowserReleaseAsset,
  byteLength: number,
  sha256: string,
): 'stored' | 'decoded' | 'undecoded' | null {
  const brotli = asset.path.endsWith('.br')
  if (byteLength === asset.bytes && sha256 === asset.sha256) {
    return brotli ? 'undecoded' : 'stored'
  }
  return brotli && byteLength === asset.contentBytes && sha256 === asset.contentSha256
    ? 'decoded'
    : null
}
