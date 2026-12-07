import { expect, it } from 'bun:test'
import { parseWasmShare } from './wasm-share'

it('reads an unset Wasm share as 100 and an integer from 0 to 100 as itself', () => {
  expect(parseWasmShare(undefined)).toBe(100)
  for (const share of [0, 1, 9, 10, 30, 99, 100]) {
    expect(parseWasmShare(String(share))).toBe(share)
  }
})

it('rejects any other Wasm share instead of running everyone on Wasm', () => {
  for (const value of ['', ' 30', '30%', '030', '-1', '101', '30.5', '1e1', 'all', '0x1e']) {
    expect(() => parseWasmShare(value)).toThrow('VITE_ENGINE_WASM_SHARE must be an integer')
  }
})
