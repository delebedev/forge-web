// The host's half of the engine image: a copy of everything the module holds, its parked game thread
// included, which a fresh instance of the same module can take over. The module's half is
// `browser-engine/src/wasmShim/java/forge/web/wasm/shim/HeapImage.java`.

/** Opens every copy, before the length of its first stream. A change of the format needs another. */
const FORMAT = 0x31_49_57_46
const HEADER = 8
/** How much the module takes at a time. */
const PIECE = 1 << 20

/** What the engine takes for the time while it starts: 1 January 2026. */
const START = 1_767_225_600_000

type EngineFunction = (event: unknown) => void
type Imports = Record<string, Record<string, unknown>>

/** What a module compiled with the image plugin exports for it. */
export type ImageExports = {
  holdClock(): void
  keepImageBase(): string
  /** Answers an empty text, or why this engine cannot be copied; after a throw the engine must not go on. */
  saveImage(write: (stream: number, bytes: Int8Array) => void): string
  loadImage(read: (stream: number) => Int8Array | null): number
}

/**
 * Supplies what the module cannot do itself: name a function by a number that holds in every instance, and list and
 * restart its timers. Pass `install` to the loader as `installImports`, and the instance to `attach` before any copy.
 * Without `images` the module runs on TeaVM's own clock, timers and references, and only gets the names it imports.
 */
export function engineImageHost(images: boolean) {
  const queues = new WeakMap<object, WeakRef<object>>()
  // References whose object was already collected when the copy was taken.
  const cleared = new WeakSet<object>()
  const timers = new Map<
    number,
    { handle: ReturnType<typeof setTimeout>; due: number; event: unknown; run: EngineFunction }
  >()
  let listed: [number, { due: number; event: unknown; run: EngineFunction }][] = []
  let nextTimer = 1
  let functions: WebAssembly.Table
  let collectedString: (entry: unknown) => void
  // By a function's place in the module, which is its name. The function itself is no key: WebKit hands out one
  // object for it from the table and another from a reference.
  let numbers: Map<string, number> | undefined
  let held = false
  const now = () => (held ? START : Date.now())

  const setTimer = (id: number, delay: number, event: unknown, run: EngineFunction) => {
    const handle = setTimeout(() => {
      timers.delete(id)
      run(event)
    }, delay)
    timers.set(id, { handle, due: Date.now() + delay, event, run })
  }
  const functionNumber = (run: EngineFunction | null) => {
    if (run === null) {
      return -1
    }
    if (!numbers) {
      numbers = new Map()
      for (let i = 0; i < functions.length; i++) {
        const listed = functions.get(i) as EngineFunction | null
        if (listed) {
          numbers.set(listed.name, i)
        }
      }
    }
    const number = numbers.get(run.name)
    if (number === undefined) {
      throw new Error('The engine image met a function that is not in the module’s table')
    }
    return number
  }

  const replaceHost = (imports: Imports) => {
    const createWeakRef = imports['teavm']!['createWeakRef'] as (
      value: unknown,
      reference: unknown,
      queue: object | null,
    ) => object
    imports['teavm']!['createWeakRef'] = (
      value: unknown,
      reference: unknown,
      queue: object | null,
    ) => {
      // Only a copy has no value here. A stand-in is collected in its place, so the queue still hears of it.
      const weak = createWeakRef(value ?? {}, reference, queue)
      if (value === null) {
        cleared.add(weak)
      }
      if (queue !== null) {
        queues.set(weak, new WeakRef(queue))
      }
      return weak
    }
    const createStringWeakRef = imports['teavm']!['createStringWeakRef'] as (
      value: string | null,
      entry: unknown,
    ) => object
    imports['teavm']!['createStringWeakRef'] = (value: string | null, entry: unknown) => {
      if (value !== null) {
        return createStringWeakRef(value, entry)
      }
      // An interned string that was already collected: the pool drops its entry as soon as the copy is in.
      queueMicrotask(() => collectedString(entry))
      return { deref: () => null }
    }
    // TeaVM answers undefined for a collected string, which the module's type does not take.
    const stringDeref = imports['teavm']!['stringDeref'] as (weak: object) => unknown
    imports['teavm']!['stringDeref'] = (weak: object) => stringDeref(weak) ?? null
    const deref = imports['teavm']!['deref'] as (weak: object) => unknown
    imports['teavm']!['deref'] = (weak: object) => (cleared.has(weak) ? null : deref(weak))
    imports['teavmDate']!['currentTimeMillis'] = now
    Object.assign(imports['teavmAsync']!, {
      offer: (event: unknown, run: EngineFunction, time: number) => {
        const id = nextTimer++
        setTimer(id, Math.max(0, time - now()), event, run)
        return id
      },
      kill: (id: number) => {
        clearTimeout(timers.get(id)?.handle)
        timers.delete(id)
      },
    })
  }

  return {
    install(imports: Imports) {
      if (images) {
        replaceHost(imports)
      }
      imports['forgeHeapImage'] = {
        functionNumber,
        functionAt: (number: number) => (number < 0 ? null : functions.get(number)),
        queueOf: (weak: object | null) => (weak && queues.get(weak)?.deref()) ?? null,
        timerCount: () => (listed = [...timers]).length,
        timerId: (index: number) => listed[index]![0],
        timerDelay: (index: number) => Math.max(0, listed[index]![1].due - Date.now()),
        timerEvent: (index: number) => listed[index]![1].event,
        timerFunction: (index: number) => functionNumber(listed[index]![1].run),
        setTimer: (id: number, delay: number, event: unknown, number: number) => {
          setTimer(id, delay, event, functions.get(number) as EngineFunction)
          nextTimer = Math.max(nextTimer, id + 1)
        },
      }
    },
    attach(instance: WebAssembly.Instance) {
      functions = instance.exports['heapImage.functions'] as WebAssembly.Table
      collectedString = instance.exports[
        'teavm.reportGarbageCollectedString'
      ] as typeof collectedString
    },
    /**
     * Runs the engine's start with its clocks standing still, so that every instance holds the same afterwards, and
     * notes that as what its images start from.
     */
    async start<T>(engine: ImageExports, initialize: () => Promise<T>): Promise<T> {
      held = true
      engine.holdClock()
      try {
        return await initialize()
      } finally {
        held = false
        engine.keepImageBase()
      }
    },
  }
}

/** A copy, or why there is none, which leaves the engine as it was. */
export type EngineImage = { image: Uint8Array<ArrayBuffer> } | { refused: string }

/** Copies the engine. After a throw the engine must be thrown away. */
export function saveEngineImage(engine: ImageExports): EngineImage {
  const streams: [types: Int8Array[], data: Int8Array[]] = [[], []]
  const refused = engine.saveImage((stream, bytes) => streams[stream]!.push(bytes))
  if (refused) {
    return { refused }
  }
  const [types, data] = streams.map((pieces) => pieces.reduce((sum, { length }) => sum + length, 0))
  let image: Uint8Array<ArrayBuffer>
  try {
    image = new Uint8Array(HEADER + types! + data!)
  } catch (error) {
    return { refused: String(error) }
  }
  const header = new DataView(image.buffer)
  header.setUint32(0, FORMAT, true)
  header.setUint32(4, types!, true)
  let at = HEADER
  for (const piece of streams.flat()) {
    image.set(new Uint8Array(piece.buffer, piece.byteOffset, piece.length), at)
    at += piece.length
  }
  return { image }
}

/** Gives a fresh instance the copy's whole state. After a throw the instance must be thrown away. */
export function loadEngineImage(engine: ImageExports, image: Uint8Array): void {
  const header = new DataView(image.buffer, image.byteOffset, image.byteLength)
  if (image.length < HEADER || header.getUint32(0, true) !== FORMAT) {
    throw new Error('These bytes are not an engine image')
  }
  const split = HEADER + header.getUint32(4, true)
  const at = [HEADER, split]
  const end = [split, image.length]
  engine.loadImage((stream) => {
    const from = at[stream]!
    const to = Math.min(from + PIECE, end[stream]!)
    at[stream] = to
    return from < to ? new Int8Array(image.buffer, image.byteOffset + from, to - from) : null
  })
}
