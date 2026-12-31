/** What a page and its engine exchanged over one match, in the order the page saw it. */
export type TapeEvent =
  | {
      sent: Uint8Array
      /** Where the match's random stream stood as the engine took it, when known. */
      random?: number
    }
  | { frame: Uint8Array }

/** A stopped match: the whole engine, and all that led to it, so a page can rebuild its own half. */
export type EngineCopy = {
  /** The release that made it, and the only one that can load it. */
  engineBuild: string
  image: Uint8Array
  tape: TapeEvent[]
  /** Where the match's random stream stands in the image. */
  random: number
}

const FRAME = 0
const SENT = 1
const NO_RANDOM = -1

const isSent = (event: TapeEvent) => 'sent' in event

/** How many inputs the engine had taken. */
export const tapeInputs = (tape: TapeEvent[]): Uint8Array[] =>
  tape.flatMap((event) => ('sent' in event ? [event.sent] : []))

export class EngineTape {
  private events: TapeEvent[] = []

  constructor(earlier: TapeEvent[] = []) {
    this.events = [...earlier]
  }

  sent(bytes: Uint8Array): (random: number | undefined) => void {
    const event: TapeEvent = { sent: bytes }
    this.events.push(event)
    return (random) => {
      if (random != null) {
        event.random = random
      }
    }
  }

  frame(bytes: Uint8Array): void {
    this.events.push({ frame: bytes })
  }

  /**
   * Call as the engine is asked for its image. The answer, called as the image arrives, is what the image holds:
   * the engine takes commands in order, so frames that came meanwhile are in it and inputs sent meanwhile are not.
   */
  mark(): () => TapeEvent[] {
    const asked = this.events.length
    return () => this.events.filter((event, index) => index < asked || !isSent(event))
  }
}

/** One record per event: its kind, its length, where the random stream stood, its bytes. */
export function encodeTape(tape: TapeEvent[]): Uint8Array<ArrayBuffer> {
  const HEAD = 13
  const parts = tape.map((event) => ('sent' in event ? event.sent : event.frame))
  const out = new Uint8Array(parts.reduce((sum, { length }) => sum + HEAD + length, 0))
  const view = new DataView(out.buffer)
  let at = 0
  tape.forEach((event, index) => {
    const bytes = parts[index]!
    view.setUint8(at, 'sent' in event ? SENT : FRAME)
    view.setUint32(at + 1, bytes.length)
    view.setFloat64(at + 5, ('sent' in event ? event.random : undefined) ?? NO_RANDOM)
    out.set(bytes, at + HEAD)
    at += HEAD + bytes.length
  })
  return out
}

export function decodeTape(bytes: Uint8Array): TapeEvent[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tape: TapeEvent[] = []
  for (let at = 0; at < bytes.length;) {
    const kind = view.getUint8(at)
    const from = at + 13
    const to = from + view.getUint32(at + 1)
    if (kind > SENT || to > bytes.length) {
      throw new Error('These bytes are not an engine tape')
    }
    const random = view.getFloat64(at + 5)
    const payload = bytes.slice(from, to)
    tape.push(
      kind === FRAME
        ? { frame: payload }
        : { sent: payload, ...(random === NO_RANDOM ? {} : { random }) },
    )
    at = to
  }
  return tape
}
