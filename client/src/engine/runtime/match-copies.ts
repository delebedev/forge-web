import { localStore } from '@shared/browser-storage'
import {
  decodeTape,
  encodeTape,
  tapeInputs,
  type EngineCopy,
  type TapeEvent,
} from '@engine/worker/engine-tape'
import type { SavedMatch } from './saved-match'

/**
 * A copy of the engine is kept beside a saved match, so that a resume loads it and replays only the
 * inputs sent since. It works on the release that made it. The inputs stay the save: whenever a copy
 * is missing or in doubt, the whole match replays as it does without one.
 */
export type SavedCopy = {
  engineBuild: string
  random: number
  /** Both gzipped: the checksum that comes with it refuses bytes that changed on disk. */
  image: Uint8Array
  tape: Uint8Array
}

const KEY = 'forge-web.engine.matchCopies'

/** Off unless the build turns it on; this device's own setting decides over it. */
export function matchCopiesEnabled(
  setting: string | undefined = import.meta.env['VITE_MATCH_COPIES'],
): boolean {
  const own = localStore.getItem(KEY)
  return typeof CompressionStream !== 'undefined' && (own ?? setting) === 'on'
}

async function through(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
  const body = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(body).arrayBuffer())
}

export async function packCopy(copy: EngineCopy): Promise<SavedCopy> {
  const [image, tape] = await Promise.all(
    [copy.image, encodeTape(copy.tape)].map((bytes) =>
      through(bytes, new CompressionStream('gzip')),
    ),
  )
  return { ...copy, image: image!, tape: tape! }
}

/** The copy, or null when it is not one of this very match on its own engine. */
export async function unpackCopy(copy: SavedCopy, saved: SavedMatch): Promise<EngineCopy | null> {
  if (copy.engineBuild !== saved.config.engineBuild) {
    return null
  }
  let image: Uint8Array
  let tape: TapeEvent[]
  try {
    image = await through(copy.image, new DecompressionStream('gzip'))
    tape = decodeTape(await through(copy.tape, new DecompressionStream('gzip')))
  } catch {
    return null
  }
  const inputs = tapeInputs(tape)
  const begins =
    inputs.length <= saved.inputs.length &&
    inputs.every((bytes, index) => {
      const other = saved.inputs[index]!
      return bytes.length === other.length && bytes.every((byte, at) => byte === other[at])
    })
  return begins ? { ...copy, image, tape } : null
}

/** How long nothing may move before a copy: an engine still at work cannot be copied, or not exactly. */
const CALM_MS = 300

/** Takes a copy while the player thinks: at the first decision of each turn that leaves the time. */
export class MatchCopier {
  private readonly take: () => Promise<EngineCopy | { refused: string }>
  private readonly keep: (copy: EngineCopy) => Promise<void>
  private timer: ReturnType<typeof setTimeout> | undefined
  private deciding: boolean
  private turn: number
  private copiedTurn = -1
  private copying = false
  private stopped = false

  constructor(
    take: () => Promise<EngineCopy | { refused: string }>,
    /** Rejects when copies cannot be kept: the copier then stops. */
    keep: (copy: EngineCopy) => Promise<void>,
    /** Where a match that was rebuilt stands. */
    { deciding = false, turn = 0 } = {},
  ) {
    this.take = take
    this.keep = keep
    this.deciding = deciding
    this.turn = turn
    this.wait()
  }

  received(turn: number, decision: boolean): void {
    this.turn = turn
    this.deciding ||= decision
    this.wait()
  }

  sent(): void {
    this.deciding = false
    clearTimeout(this.timer)
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
  }

  private wait(): void {
    clearTimeout(this.timer)
    if (this.deciding && !this.stopped && !this.copying && this.turn !== this.copiedTurn) {
      this.timer = setTimeout(() => void this.copy(), CALM_MS)
    }
  }

  private async copy(): Promise<void> {
    this.copying = true
    const turn = this.turn
    try {
      const copy = await this.take()
      if ('image' in copy && !this.stopped) {
        await this.keep(copy)
        this.copiedTurn = turn
      }
    } catch {
      // The engine stopped, which its owner handles, or the browser cannot store a copy.
      this.stop()
    } finally {
      this.copying = false
    }
  }
}
