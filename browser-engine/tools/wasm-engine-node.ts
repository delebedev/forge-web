// Loads the WasmGC engine in Node (Bun cannot validate the module) through the same exports the browser worker uses.
// See browser-engine/README.md, "Wasm module interface".
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'

import protobuf from 'protobufjs'

import messagesDescriptor from '../../client/src/engine/generated/messages.json' with { type: 'json' }
import type { EngineExports } from '../../client/src/engine/worker/wasm-worker/engine-module'
import {
  engineImageHost,
  loadEngineImage,
  saveEngineImage,
} from '../../client/src/engine/worker/wasm-worker/heap-image.ts'

export type EngineEvent = { event: string; data: string }

type Listener = (event: string, data: string) => void

/** The worker's exports, and the canaries only the parity gate calls. */
export type WasmEngine = EngineExports & {
  semanticsCanary(): string
  monitorCanary(): Promise<string>
  stallNextAiCheck(ms: number): void
  scaleAiClock(factor: number): void
}

type TeaVMGlobal = {
  TeaVM: {
    wasmGC: {
      load(
        src: Uint8Array,
        options?: {
          installImports(
            imports: Parameters<ReturnType<typeof engineImageHost>['install']>[0],
          ): void
        },
      ): Promise<{ exports: WasmEngine; instance: WebAssembly.Instance }>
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
  // After a release build the catalog manifest names the release's brotli files.
  if (name.endsWith('.gz')) {
    bytes = gunzipSync(bytes)
  } else if (name.endsWith('.br')) {
    bytes = brotliDecompressSync(bytes)
  }
  if (sha256(bytes) !== expected) {
    throw new Error(`Catalog checksum mismatch: ${name}`)
  }
  return bytes
}

/**
 * One loaded module with its catalog installed. Events go to `onEvent` and frames to `onFrame`
 * until replaced; a frame's payload is base64, the form the journals and digests use.
 */
export class NodeEngine {
  onEvent: Listener = () => {}
  onFrame: (matchId: string, payload: string, seat: number) => void = () => {}
  catalogVersion = ''
  timings = { loadMs: 0, initializeMs: 0 }

  readonly engine: WasmEngine

  private constructor(engine: WasmEngine) {
    this.engine = engine
  }

  /** With `images`, the engine can be copied and can take a copy over, as in a worker started so. */
  static async load(
    moduleDir: string,
    catalogDir: string,
    { images = false } = {},
  ): Promise<NodeEngine> {
    const loadStarted = performance.now()
    await import(pathToFileURL(path.resolve(moduleDir, 'engine-wasm-runtime.js')).href)
    const module = path.resolve(moduleDir, 'engine-wasm.wasm')
    // The Gradle build leaves the plain module, a built release only its compressed copies.
    const bytes = existsSync(module)
      ? readFileSync(module)
      : gunzipSync(readFileSync(`${module}.gz`))
    const host = engineImageHost(images)
    const { exports, instance } = await (globalThis as unknown as TeaVMGlobal).TeaVM.wasmGC.load(
      bytes,
      { installImports: (imports) => host.install(imports) },
    )
    if (images) {
      host.attach(instance)
    }
    exports.main([])
    const node = new NodeEngine(exports)
    exports.setListener(
      (event, data) => node.onEvent(event, data),
      (matchId, seat, bytes) =>
        node.onFrame(
          matchId,
          Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
          seat,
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
      const bytes = catalogFile(catalogDir, entry.file, entry.sha256)
      exports.addFile(virtual, new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    }
    let failure = ''
    node.onEvent = (event, data) => {
      if (event === 'error') {
        failure = data
      }
    }
    const initializeStarted = performance.now()
    const initialize = async () => {
      node.catalogVersion = await exports.initialize(
        files.archive[0],
        `/files/browser-engine/${manifest.archive.sha256}`,
        files.index[0],
        manifest.archive.sha256,
        true,
        files.cardNames[0],
      )
      for (const [virtual] of Object.values(files)) {
        exports.removeFile(virtual)
      }
    }
    await (images ? host.start(exports, initialize) : initialize())
    node.timings.initializeMs = performance.now() - initializeStarted
    if (!node.catalogVersion) {
      throw new Error(`Catalog initialization failed: ${failure}`)
    }
    return node
  }

  /** Hands everything this engine holds to `next`, a fresh one, which goes on in its place. */
  moveTo(next: NodeEngine) {
    const copy = saveEngineImage(this.engine)
    if ('refused' in copy) {
      throw new Error(copy.refused)
    }
    loadEngineImage(next.engine, copy.image)
    next.onEvent = this.onEvent
    next.onFrame = this.onFrame
    const left = () => {
      next.onEvent('error', 'the engine that was copied went on')
    }
    this.onEvent = left
    this.onFrame = left
  }
}

export interface GameInput {
  /**
   * How many of seat 1's frames the recorder had seen when it sent this message. The replay waits for that many only for a
   * message that answers no prompt; see {@link InputFeed}.
   */
  afterFrames: number
  /**
   * The highest message id the engine had sent to any seat by then, when known. Ids count over the whole table, so
   * this also places a message among frames only a guest received. It replaces `afterFrames`.
   */
  afterMessage?: number
  /** The client message in base64, as the parity recorder's inputs file holds it. */
  payload: string
  seat?: number
}

export interface GameSpec {
  deck1: string
  deck2: string
  additionalAiDecks?: string[]
  seed: number
  matchId: string
  gameType: 'constructed' | 'commander' | 'puzzle'
  /**
   * The seats people play, seat 1 by default; `inputs` holds their messages. Empty is a game only the AI plays: the
   * harness watches it and needs no inputs beyond the bootstrap.
   */
  people?: number[]
  /** For `puzzle`: its id and text (the decks are then empty). */
  puzzleId?: string
  puzzleText?: string
  inputs?: GameInput[]
  aiTimeoutSeconds: number
  /** Replay these recorded AI cuts (a run's `aiCuts`) instead of reading the clock; absent plays live. */
  aiCuts?: number[]
  /** Fail the game when no frame arrives for this long. */
  stallMs?: number
  /** End the game once this many frames have arrived, keeping only those; it then counts as completed. */
  untilFrames?: number
  /** End the game, as completed, once this many frames have arrived after its first `ai-timeout`. */
  framesAfterAiTimeout?: number
  /** End the game, as completed, at the first frame of a later turn, keeping the frames before it. */
  untilTurn?: number
  /**
   * Before each of these inputs, counted from 1, move the match to the engine `to` answers. With `aiCuts`, as a page
   * resumes it: the copy is of a live game, and the new engine is told the cuts the game recorded.
   */
  move?: { before: number[]; to: () => Promise<NodeEngine>; aiCuts?: number[] }
}

export interface GameRun {
  frames: string[]
  guestFrames: string[]
  /** The engine's `result` event; empty for AI-vs-AI, which ends on `MatchCompleted`. */
  result: string
  completed: boolean
  aiTimeouts: string[]
  /** The engine's `ai-cut` numbers: the checks where the AI's time limit cut a decision off. */
  aiCuts: number[]
  /** The last turn a frame showed. */
  turn: number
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
  return message['matchGameRoomStateChangedEvent']?.gameRoomInfo?.stateType === 'MatchCompleted'
}

const clientMessage = greRoot.lookupType(
  'wotc.mtgo.gre.external.messaging.ClientToMatchServiceMessage',
)
const clientGreMessage = greRoot.lookupType('wotc.mtgo.gre.external.messaging.ClientToGREMessage')
const clientGreType = greRoot.lookupEnum(
  'wotc.mtgo.gre.external.messaging.ClientToMatchServiceMessageType',
).values['ClientToGremessage']

/** The highest turn number the frame's game states carry, or 0. */
export function frameTurn(payload: string): number {
  const message = serviceMessage.decode(Buffer.from(payload, 'base64')) as unknown as {
    greToClientEvent?: {
      greToClientMessages?: { gameStateMessage?: { turnInfo?: { turnNumber?: number } } }[]
    }
  }
  return Math.max(
    0,
    ...(message.greToClientEvent?.greToClientMessages ?? []).map(
      (gre) => gre.gameStateMessage?.turnInfo?.turnNumber ?? 0,
    ),
  )
}

/** The message id of the prompt a client message answers (its `respId`), or 0 when it answers none. */
export function answeredPrompt(payload: string): number {
  const message = clientMessage.decode(Buffer.from(payload, 'base64')) as unknown as {
    clientToMatchServiceMessageType: number
    payload: Uint8Array
  }
  if (message.clientToMatchServiceMessageType !== clientGreType) {
    return 0
  }
  return (clientGreMessage.decode(message.payload) as unknown as { respId: number }).respId
}

/** The ids of the GRE messages a frame carries. */
function messageIds(payload: string): number[] {
  const message = serviceMessage.decode(Buffer.from(payload, 'base64')) as unknown as {
    greToClientEvent?: { greToClientMessages?: { msgId: number }[] }
  }
  return (message.greToClientEvent?.greToClientMessages ?? []).map((gre) => gre.msgId)
}

/**
 * Releases recorded client messages to the module in order. An answer goes once the module has emitted the prompt
 * it answers (its `respId`), whichever frame carried it. The recorder's frame count is not a key for answers: it
 * counts the JVM's deliveries, and the JVM's threads may split one delivery that the single-threaded module sends
 * as one frame, so a count can name a frame the module never emits. A message that answers no prompt (the
 * bootstrap, a concede) goes once the module has emitted the last message the recorder had seen, or as many frames
 * when the recording does not name that message.
 */
export class InputFeed {
  private readonly inputs: GameInput[]
  private readonly prompts: number[]
  private readonly lastById: number
  private readonly seen = new Map([1, 2, 3, 4].map((seat) => [seat, new Set<number>()]))
  private frames = 0
  private lastMessage = 0
  private next = 0

  constructor(inputs: GameInput[]) {
    this.inputs = inputs
    this.prompts = inputs.map((input) => answeredPrompt(input.payload))
    this.lastById = inputs
      .map((input, index) => this.prompts[index] > 0 || input.afterMessage !== undefined)
      .lastIndexOf(true)
  }

  /** Notes a frame the module emitted. */
  frame(payload: string, seat = 1) {
    // A table's stored game holds only its host's frames, so only those can be counted.
    if (seat === 1) {
      this.frames++
    }
    // Once no message waits for an id, the frames need no decoding (an AI-vs-AI game sends only its bootstrap).
    if (this.next > this.lastById) {
      return
    }
    for (const id of messageIds(payload)) {
      this.seen.get(seat)?.add(id)
      this.lastMessage = Math.max(this.lastMessage, id)
    }
  }

  /** The messages now due, in recorded order; each is returned once. */
  due(): GameInput[] {
    const due: GameInput[] = []
    while (this.next < this.inputs.length && this.ready(this.next)) {
      due.push(this.inputs[this.next++])
    }
    return due
  }

  /** What the next message waits for, for a stall report; empty once every message went. */
  waiting(): string {
    if (this.next >= this.inputs.length) {
      return ''
    }
    const prompt = this.prompts[this.next]
    const input = `input ${this.next + 1} of ${this.inputs.length}`
    const { afterFrames, afterMessage } = this.inputs[this.next]
    if (prompt) {
      return `${input} waits for prompt ${prompt} (recorded after frame ${afterFrames})`
    }
    return afterMessage === undefined
      ? `${input} waits for frame ${afterFrames}`
      : `${input} waits for message ${afterMessage}`
  }

  private ready(index: number): boolean {
    const prompt = this.prompts[index]
    const input = this.inputs[index]
    if (prompt) {
      return this.seen.get(input.seat ?? 1)?.has(prompt) === true
    }
    return input.afterMessage === undefined
      ? this.frames >= input.afterFrames
      : this.lastMessage >= input.afterMessage
  }
}

/** The client's authenticate and connect messages for seat 1, as `client/src/engine/wire/gre-bootstrap.ts` builds them. */
function bootstrapMessages(matchId: string, seat: number): Uint8Array[] {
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
    systemSeatId: seat,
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
  let { engine } = node
  const run: GameRun = {
    frames: [],
    guestFrames: [],
    result: '',
    completed: false,
    aiTimeouts: [],
    aiCuts: [],
    turn: 0,
    errors: [],
    ms: 0,
    longestBusyMs: 0,
    longStretches: [],
  }
  const inputs = spec.inputs ?? []
  const people = spec.people ?? [1]
  // The seats with a connection: a watched game has one, on seat 1.
  const seats = people.length > 0 ? people : [1]
  const feed = new InputFeed(inputs)
  let settle: () => void = () => {}
  const finished = new Promise<void>((resolve) => {
    settle = resolve
  })
  let pending = Promise.resolve()
  let sent = 0
  const send = (payload: string, seat = 1) => {
    pending = pending.then(async () => {
      if (spec.move?.before.includes(++sent)) {
        const next = await spec.move.to()
        const { aiCuts } = spec.move
        if (aiCuts) {
          await engine.liveAiClock()
        }
        node.moveTo(next)
        node = next
        engine = next.engine
        if (aiCuts) {
          await engine.replayAiCuts(aiCuts.join(','))
        }
      }
      const bytes = Buffer.from(payload, 'base64')
      await engine.receive(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), seat)
    })
  }
  const sendDue = () => {
    for (const { payload, seat } of feed.due()) {
      send(payload, seat)
    }
  }
  let lastFrameAt = performance.now()
  let firstAiTimeoutAt: number | undefined
  let completed = false
  const completedSeats = new Set<number>()
  node.onFrame = (matchId, payload, seat) => {
    if (matchId === spec.matchId) {
      if (
        (spec.untilFrames !== undefined && run.frames.length >= spec.untilFrames) ||
        (spec.untilTurn !== undefined && completed)
      ) {
        return
      }
      if (spec.untilTurn !== undefined && seat === 1) {
        const turn = frameTurn(payload)
        if (turn > spec.untilTurn) {
          completed = true
          settle()
          return
        }
        run.turn = Math.max(run.turn, turn)
      }
      const frames = seat === 1 ? run.frames : run.guestFrames
      frames.push(payload)
      feed.frame(payload, seat)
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
        completedSeats.add(seat)
        if (completedSeats.size === seats.length) {
          completed = true
          settle()
        }
      } else {
        sendDue()
      }
    }
  }
  node.onEvent = (event, data) => {
    switch (event) {
      case 'ai-cut':
        run.aiCuts.push(Number(data))
        break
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
      const waiting = feed.waiting()
      run.errors.push(
        `stalled: no frame for ${stallMs} ms after ${run.frames.length} frames${waiting ? `; ${waiting}` : ''}`,
      )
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
    people.join(','),
    spec.aiCuts !== undefined,
    spec.aiCuts?.join(',') ?? '',
    JSON.stringify(spec.additionalAiDecks ?? []),
  )
  if (!response || response.includes('deckRejected')) {
    clearInterval(watchdog)
    clearInterval(busy)
    throw new Error(`start failed: ${response || run.errors.join('\n')}`)
  }
  if (inputs.length === 0) {
    for (const seat of seats) {
      for (const message of bootstrapMessages(spec.matchId, seat)) {
        send(base64(message), seat)
      }
    }
  } else {
    sendDue()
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

/** The first frame two runs differ at, or -1. */
export function firstDifference(a: string[], b: string[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return i
    }
  }
  return -1
}
