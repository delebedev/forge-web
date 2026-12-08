// Loads the WasmGC engine in Node (Bun cannot validate the module) through the same exports the browser worker uses.
// See browser-engine/README.md, "Wasm module interface".
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'

import protobuf from 'protobufjs'

import messagesDescriptor from '../../src/engine/generated/messages.json' with { type: 'json' }

export type EngineEvent = { event: string; data: string }

type Listener = (event: string, data: string) => void

export interface WasmEngine {
  setListener(listener: Listener, frames: (matchId: string, bytes: Int8Array) => void): void
  /** `bytes`: one char per byte, as the browser adapter passes them. */
  addFile(path: string, bytes: string): void
  removeFile(path: string): void
  failureDiagnostic(): string
  semanticsCanary(): string
  monitorCanary(): Promise<string>
  stallNextAiCheck(ms: number): void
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
  ): Promise<string>
  receive(payload: Int8Array): Promise<string>
  close(): Promise<string>
  memory(): Promise<string>
  draft(request: string): Promise<string>
  draftComplete(request: string): Promise<string>
  sealed(request: string): Promise<string>
  validatePuzzle(text: string): Promise<string>
}

type TeaVMGlobal = {
  TeaVM: {
    wasmGC: {
      load(src: Uint8Array): Promise<{ exports: WasmEngine & { main(args: string[]): void } }>
    }
  }
}

interface CatalogManifest {
  archive: { file: string; sha256: string }
  index: { file: string; sha256: string }
  cardNames: { file: string; sha256: string }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function catalogFile(dir: string, name: string, expected: string): Uint8Array {
  let bytes: Uint8Array = readFileSync(path.join(dir, name))
  if (name.endsWith('.gz')) {
    bytes = gunzipSync(bytes)
  }
  if (sha256(bytes) !== expected) {
    throw new Error(`Catalog checksum mismatch: ${name}`)
  }
  return bytes
}

/** One loaded module with its catalog installed. Events go to `onEvent` until replaced. */
export class NodeEngine {
  onEvent: Listener = () => {}
  catalogVersion = ''
  timings = { loadMs: 0, initializeMs: 0 }

  readonly engine: WasmEngine

  private constructor(engine: WasmEngine) {
    this.engine = engine
  }

  static async load(moduleDir: string, catalogDir: string): Promise<NodeEngine> {
    const loadStarted = performance.now()
    await import(pathToFileURL(path.resolve(moduleDir, 'engine-wasm-runtime.js')).href)
    const bytes = readFileSync(path.resolve(moduleDir, 'engine-wasm.wasm'))
    const { exports } = await (globalThis as unknown as TeaVMGlobal).TeaVM.wasmGC.load(bytes)
    exports.main([])
    const node = new NodeEngine(exports)
    // Frames reach `onEvent` as the JSON `[matchId, base64]` the journals and digests use.
    exports.setListener(
      (event, data) => node.onEvent(event, data),
      (matchId, bytes) =>
        node.onEvent(
          'frame',
          JSON.stringify([
            matchId,
            Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
          ]),
        ),
    )
    node.timings.loadMs = performance.now() - loadStarted

    const manifest = JSON.parse(
      readFileSync(path.join(catalogDir, 'manifest.json'), 'utf8'),
    ) as CatalogManifest
    const files = {
      archive: ['/str/catalog.zip', manifest.archive],
      index: ['/str/catalog-index.json', manifest.index],
      cardNames: ['/str/cardsfolder.index', manifest.cardNames],
    } as const
    for (const [virtual, entry] of Object.values(files)) {
      exports.addFile(
        virtual,
        Buffer.from(catalogFile(catalogDir, entry.file, entry.sha256)).toString('latin1'),
      )
    }
    let failure = ''
    node.onEvent = (event, data) => {
      if (event === 'error') {
        failure = data
      }
    }
    const initializeStarted = performance.now()
    node.catalogVersion = await exports.initialize(
      files.archive[0],
      `/files/browser-engine/${manifest.archive.sha256}`,
      files.index[0],
      manifest.archive.sha256,
      true,
      files.cardNames[0],
    )
    node.timings.initializeMs = performance.now() - initializeStarted
    for (const [virtual] of Object.values(files)) {
      exports.removeFile(virtual)
    }
    if (!node.catalogVersion) {
      throw new Error(`Catalog initialization failed: ${failure}`)
    }
    return node
  }
}

export interface GameInput {
  /** Send once this many frames have been emitted. */
  afterFrames: number
  /** Base64 client message, as the worker passes to `receive`. */
  payload: string
}

export interface GameSpec {
  deck1: string
  deck2: string
  seed: number
  matchId: string
  /** `ai-vs-ai` needs no inputs beyond the bootstrap; `constructed` and `puzzle` replay `inputs` for seat 1. */
  gameType: 'ai-vs-ai' | 'constructed' | 'puzzle'
  /** For `puzzle`: its id and text (the decks are then empty). */
  puzzleId?: string
  puzzleText?: string
  inputs?: GameInput[]
  aiTimeoutSeconds: number
  /** Fail the game when no frame arrives for this long. */
  stallMs?: number
  /** End the game once this many frames have arrived, keeping only those; it then counts as completed. */
  untilFrames?: number
  /** End the game, as completed, once this many frames have arrived after its first `ai-timeout`. */
  framesAfterAiTimeout?: number
}

export interface GameRun {
  frames: string[]
  /** The engine's `result` event; empty for AI-vs-AI, which ends on `MatchCompleted`. */
  result: string
  completed: boolean
  aiTimeouts: string[]
  errors: string[]
  ms: number
  /** The longest time the module held the event loop: how late a 20 ms timer ran, at worst. */
  longestBusyMs: number
  /** Each stretch over a second without a yield: its length and the frames that arrived before and during it. */
  longStretches: { ms: number; fromFrame: number; toFrame: number }[]
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

const greRoot = protobuf.Root.fromJSON(messagesDescriptor as protobuf.INamespace)
const serviceMessage = greRoot.lookupType(
  'wotc.mtgo.gre.external.messaging.MatchServiceToClientMessage',
)

/** True for the match room's `MatchCompleted` frame, the last frame of every match. */
export function isMatchCompleted(payload: string): boolean {
  const message = serviceMessage.toObject(serviceMessage.decode(Buffer.from(payload, 'base64')), {
    enums: String,
  })
  return message.matchGameRoomStateChangedEvent?.gameRoomInfo?.stateType === 'MatchCompleted'
}

/** The client's authenticate and connect messages for seat 1, as `src/engine/wire/gre-bootstrap.ts` builds them. */
function bootstrapMessages(matchId: string): Uint8Array[] {
  const type = (name: string) => greRoot.lookupType(`wotc.mtgo.gre.external.messaging.${name}`)
  const value = (enumName: string, name: string) =>
    greRoot.lookupEnum(`wotc.mtgo.gre.external.messaging.${enumName}`).values[name]
  const encode = (name: string, message: Record<string, unknown>) =>
    type(name).encode(type(name).create(message)).finish()
  const wrap = (name: string, payload: Uint8Array) =>
    encode('ClientToMatchServiceMessage', {
      requestId: 1,
      clientToMatchServiceMessageType: value('ClientToMatchServiceMessageType', name),
      payload,
    })
  const connectGre = encode('ClientToGREMessage', {
    type: value('ClientMessageType', 'ConnectReq_097b'),
    systemSeatId: 1,
    connectReq: {},
  })
  return [
    wrap(
      'AuthenticateRequest_f487',
      encode('AuthenticateRequest', {
        clientId: 'forge-web-gre-1',
        playerName: 'Web Player',
        inactivityTimeoutMs: 0,
      }),
    ),
    wrap(
      'ClientToMatchDoorConnectRequest_f487',
      encode('ClientToMatchDoorConnectRequest', { matchId, clientToGreMessageBytes: connectGre }),
    ),
  ]
}

/** Plays one game through `start` and `receive` and resolves when the engine reports the result. */
export async function playGame(node: NodeEngine, spec: GameSpec): Promise<GameRun> {
  const { engine } = node
  const run: GameRun = {
    frames: [],
    result: '',
    completed: false,
    aiTimeouts: [],
    errors: [],
    ms: 0,
    longestBusyMs: 0,
    longStretches: [],
  }
  const inputs = spec.inputs ?? []
  let next = 0
  let settle: () => void = () => {}
  const finished = new Promise<void>((resolve) => {
    settle = resolve
  })
  let pending = Promise.resolve()
  const send = (payload: string) => {
    pending = pending.then(async () => {
      const bytes = Buffer.from(payload, 'base64')
      await engine.receive(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    })
  }
  const feed = () => {
    while (next < inputs.length && run.frames.length >= inputs[next].afterFrames) {
      send(inputs[next++].payload)
    }
  }
  let lastFrameAt = performance.now()
  let firstAiTimeoutAt: number | undefined
  let completed = false
  node.onEvent = (event, data) => {
    switch (event) {
      case 'frame': {
        const [matchId, payload] = JSON.parse(data) as [string, string]
        if (matchId === spec.matchId) {
          if (spec.untilFrames !== undefined && run.frames.length >= spec.untilFrames) {
            break
          }
          run.frames.push(payload)
          lastFrameAt = performance.now()
          if (
            run.frames.length === spec.untilFrames ||
            (spec.framesAfterAiTimeout !== undefined &&
              firstAiTimeoutAt !== undefined &&
              run.frames.length >= firstAiTimeoutAt + spec.framesAfterAiTimeout)
          ) {
            completed = true
            settle()
          } else if (isMatchCompleted(payload)) {
            // A watched AI-vs-AI match sends no `result`; its last frame is the outcome.
            completed = true
            settle()
          } else {
            feed()
          }
        }
        break
      }
      case 'ai-timeout':
        run.aiTimeouts.push(data)
        firstAiTimeoutAt ??= run.frames.length
        break
      case 'result':
        run.result = data
        break
      case 'match-error':
      case 'error':
        run.errors.push(data)
        settle()
        break
    }
  }
  const started = performance.now()
  // A timer runs only when the module yields, so its largest gap is the longest stretch without a yield.
  let tick = performance.now()
  let tickFrames = 0
  const busy = setInterval(() => {
    const now = performance.now()
    run.longestBusyMs = Math.max(run.longestBusyMs, now - tick)
    if (now - tick > 1000) {
      run.longStretches.push({ ms: now - tick, fromFrame: tickFrames, toFrame: run.frames.length })
    }
    tick = now
    tickFrames = run.frames.length
  }, 20)
  const stallMs = spec.stallMs ?? 120_000
  const watchdog = setInterval(() => {
    if (performance.now() - lastFrameAt > stallMs) {
      run.errors.push(`stalled: no frame for ${stallMs} ms after ${run.frames.length} frames`)
      settle()
    }
  }, 1_000)
  const response = await engine.start(
    spec.deck1,
    spec.deck2,
    spec.seed,
    spec.matchId,
    spec.gameType,
    spec.puzzleId ?? '',
    spec.puzzleText ?? '',
    spec.aiTimeoutSeconds,
  )
  if (!response || response.includes('deckRejected')) {
    clearInterval(watchdog)
    clearInterval(busy)
    throw new Error(`start failed: ${response || run.errors.join('\n')}`)
  }
  if (inputs.length === 0) {
    for (const message of bootstrapMessages(spec.matchId)) {
      send(base64(message))
    }
  } else {
    feed()
  }
  await finished
  run.completed = completed
  clearInterval(watchdog)
  clearInterval(busy)
  await pending
  await engine.close()
  run.ms = performance.now() - started
  return run
}

export const framesDigest = (frames: string[]) => sha256(Buffer.from(frames.join('\n')))
