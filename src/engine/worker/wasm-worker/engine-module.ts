// The one place that knows the Wasm module's own interface.
//
// Its loader script, run with `importScripts`, defines `TeaVM`, and `TeaVM.wasmGC.load(bytes)`
// loads the module from its uncompressed bytes, rejecting a module the browser cannot compile.
// Its exports: `main([])`, called once to start the runtime; `setListener(events, frames)`, where
// `events(event, data)` takes every event but frames, both strings, and `frames(matchId, bytes)`
// each frame as a fresh Int8Array; synchronous `addFile(path, bytes)`, with the bytes as a string
// of one char per byte, `removeFile(path)` and `failureDiagnostic()`, which answers the snapshot
// JSON; and one export per command in `engine-commands.ts` plus `initialize`, each answering a
// promise of a string, `""` for a failure it has reported as `error`. A command promise rejects
// only when the module itself fails (a trap).

type ModuleExports = {
  main(args: string[]): void
  setListener(
    events: (event: string, data: string) => void,
    frames: (matchId: string, bytes: Int8Array) => void,
  ): void
  addFile(path: string, bytes: string): void
  removeFile(path: string): void
  failureDiagnostic(): string
} & Record<string, (...args: unknown[]) => Promise<string>>

declare global {
  var TeaVM:
    { wasmGC: { load(bytes: Uint8Array): Promise<{ exports: ModuleExports }> } } | undefined
}

export type EngineFrame = { matchId: string; payload: Uint8Array }

export type EngineModule = {
  /** Runs one export; after a trap every call fails with the trap. */
  call(name: string, ...args: unknown[]): Promise<string>
  addFile(path: string, bytes: Uint8Array): void
  removeFile(path: string): void
  failureDiagnostic(): string
}

/**
 * `addFile` takes a file's bytes as a string of one char per byte: the module copies a string in
 * bulk, but reads a typed array other than Int8Array one element at a time.
 */
function binaryString(bytes: Uint8Array): string {
  const parts = []
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)))
  }
  return parts.join('')
}

/**
 * Loads and starts the module. Events go to `onEvent`; each frame to `onFrame`, its payload a
 * Uint8Array that owns its buffer.
 */
export async function instantiateEngine(
  moduleBytes: Uint8Array,
  onEvent: (event: string, data: string) => void,
  onFrame: (frame: EngineFrame) => void,
): Promise<EngineModule> {
  if (typeof globalThis.TeaVM?.wasmGC?.load !== 'function') {
    throw new Error('The Wasm engine loader did not define TeaVM')
  }
  const { exports: engine } = await globalThis.TeaVM.wasmGC.load(moduleBytes)
  engine.main([])
  engine.setListener(
    (event, data) => onEvent(event, data),
    (matchId, bytes) =>
      onFrame({
        matchId,
        payload: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      }),
  )
  // Nothing can run after a trap, so every later command fails with the same cause instead of
  // entering a broken module.
  let trap: { error: unknown } | null = null
  return {
    async call(name, ...args) {
      if (trap) {
        throw trap.error
      }
      try {
        return await engine[name]!(...args)
      } catch (error) {
        trap = { error }
        throw error
      }
    },
    addFile: (path, bytes) => engine.addFile(path, binaryString(bytes)),
    removeFile: (path) => engine.removeFile(path),
    failureDiagnostic: () => engine.failureDiagnostic(),
  }
}
