/** Build-time variable naming the percentage of desktop browsers that run the engine on Wasm. */
export const WASM_SHARE_ENV = 'VITE_ENGINE_WASM_SHARE'

/**
 * The Wasm share a build was configured with. Unset means 100, so development and CI builds run
 * Wasm everywhere it is supported. Anything but an integer from 0 to 100 throws: a mistyped value
 * must fail the build rather than silently mean "everyone".
 */
export function parseWasmShare(value: string | undefined): number {
  if (value === undefined) {
    return 100
  }
  if (!/^(?:100|[1-9]?[0-9])$/.test(value)) {
    throw new Error(
      `${WASM_SHARE_ENV} must be an integer from 0 to 100, got ${JSON.stringify(value)}`,
    )
  }
  return Number(value)
}
