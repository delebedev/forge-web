// The one place that knows the Wasm module's own interface.
//
// Its loader script, run with `importScripts`, defines `TeaVM`, and `TeaVM.wasmGC.load(bytes)`
// loads the module from its uncompressed bytes, rejecting a module the browser cannot compile.
// Its exports: `main([])`, called once to start the runtime; `setListener(events, frames)`, where
// `events(event, data)` takes every event but frames, both strings, and `frames(matchId, seat, bytes)`
// each frame as a fresh Int8Array; synchronous `addFile(path, bytes)`, with the bytes as an
// Int8Array, `removeFile(path)` and `failureDiagnostic()`, which answers the snapshot
// JSON; and one export per command in `engine-commands.ts` plus `initialize`, each answering a
// promise of a string, `""` for a failure it has reported as `error`. A command promise rejects
// only when the module itself fails (a trap).

import {
  engineImageHost,
  loadEngineImage,
  saveEngineImage,
  type EngineImage,
  type ImageExports,
} from './heap-image'

/** The module's exports the worker calls, as `WasmEngine.java` declares them. */
export type EngineExports = {
  main(args: string[]): void
  setPrintingLookup?(lookup: (name: string, set: string, number: string) => number): void
  setListener(
    events: (event: string, data: string) => void,
    frames: (matchId: string, seat: number, bytes: Int8Array) => void,
  ): void
  addFile(path: string, bytes: Int8Array): void
  removeFile(path: string): void
  failureDiagnostic(): string
  initialize(
    archive: string,
    destination: string,
    index: string,
    sha256: string,
    lazy: boolean,
    cardNames: string,
  ): Promise<string>
  start(
    deck1: string,
    deck2: string,
    seed: number,
    matchId: string,
    gameType: string,
    puzzleId: string,
    puzzleText: string,
    aiTimeoutSeconds: number,
    people: string,
    replayAiCuts: boolean,
    aiCuts: string,
    additionalDecks: string,
  ): Promise<string>
  replayAiCuts(aiCuts: string): Promise<string>
  liveAiClock(): Promise<string>
  randomPosition(): Promise<string>
  receive(payload: Int8Array, seat: number): Promise<string>
  receiveSilently(payload: Int8Array): Promise<string>
  detachSeat(seat: number): Promise<string>
  metadata(ids: string): Promise<string>
  decklist(text: string, gameType: string, importing: boolean): Promise<string>
  validatePuzzle(text: string): Promise<string>
  draft(request: string): Promise<string>
  draftPod(request: string): Promise<string>
  draftComplete(request: string): Promise<string>
  sealed(request: string): Promise<string>
  advice(seat: number): Promise<string>
  close(): Promise<string>
  memory(): Promise<string>
} & ImageExports

type CommandExport = {
  [N in keyof EngineExports]-?: EngineExports[N] extends (...args: never[]) => Promise<string>
    ? N
    : never
}[keyof EngineExports]

/** One call of a command export: its name, then its arguments. */
export type EngineCall = {
  [N in CommandExport]: [N, ...Parameters<EngineExports[N]>]
}[CommandExport]

declare global {
  var TeaVM:
    | {
        wasmGC: {
          load(
            bytes: Uint8Array,
            options?: { installImports(imports: Record<string, Record<string, unknown>>): void },
          ): Promise<{ exports: EngineExports; instance: WebAssembly.Instance }>
        }
      }
    | undefined
}

export type EngineFrame = { matchId: string; seat: number; payload: Uint8Array }

export type EngineModule = {
  /** Runs one export; after a trap every call fails with the trap. */
  call(...call: EngineCall): Promise<string>
  addFile(path: string, bytes: Uint8Array): void
  removeFile(path: string): void
  failureDiagnostic(): string
  /** Whether the module has trapped. */
  trapped(): boolean
  /** Runs the engine's `initialize`, so that afterwards every instance holds the same (see `heap-image.ts`). */
  starting<T>(initialize: () => Promise<T>): Promise<T>
  /** Copies the engine as it stands between two commands, or says why it cannot. A failure is a trap. */
  saveImage(): EngineImage
  /** Goes on from a copy, in place of `start`. A failure is a trap. */
  loadImage(image: Uint8Array): void
}

/**
 * Loads and starts the module. Events go to `onEvent`; each frame to `onFrame`, its payload a
 * Uint8Array that owns its buffer. Only with `images` can the engine be copied or take a copy over.
 */
export async function instantiateEngine(
  moduleBytes: Uint8Array,
  onEvent: (event: string, data: string) => void,
  onFrame: (frame: EngineFrame) => void,
  printingLookup?: (name: string, set: string, number: string) => number,
  images = false,
): Promise<EngineModule> {
  if (typeof globalThis.TeaVM?.wasmGC?.load !== 'function') {
    throw new Error('The Wasm engine loader did not define TeaVM')
  }
  const host = engineImageHost(images)
  const { exports: engine, instance } = await globalThis.TeaVM.wasmGC.load(moduleBytes, {
    installImports: host.install,
  })
  if (images) {
    host.attach(instance)
  }
  engine.main([])
  if (printingLookup) {
    engine.setPrintingLookup?.(printingLookup)
  }
  engine.setListener(
    (event, data) => onEvent(event, data),
    (matchId, seat, bytes) =>
      onFrame({
        matchId,
        seat,
        payload: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      }),
  )
  // Nothing can run after a trap, so every later command fails with the same cause instead of
  // entering a broken module.
  let trap: { error: unknown } | null = null
  const orTrap = <T>(run: () => T): T => {
    try {
      return run()
    } catch (error) {
      trap = { error }
      throw error
    }
  }
  return {
    async call(name, ...args) {
      const run = engine[name] as (...values: unknown[]) => Promise<string>
      if (trap) {
        throw trap.error
      }
      try {
        return await run(...args)
      } catch (error) {
        trap = { error }
        throw error
      }
    },
    // An Int8Array view of the same bytes: the module copies an Int8Array in bulk, any other typed
    // array one element at a time.
    addFile: (path, bytes) =>
      engine.addFile(path, new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
    removeFile: (path) => engine.removeFile(path),
    failureDiagnostic: () => engine.failureDiagnostic(),
    trapped: () => trap !== null,
    starting: (initialize) => host.start(engine, initialize),
    saveImage: () => {
      if (trap) {
        throw trap.error
      }
      return orTrap(() => saveEngineImage(engine))
    },
    loadImage: (image) => orTrap(() => loadEngineImage(engine, image)),
  }
}
