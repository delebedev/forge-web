import { decodeMessage } from '@engine/wire/gre-proto'
import { BROWSER_RECOVERY_TIMEOUT_MS, greInput } from './browser-match-recovery'
import { frameDigest } from './frame-chain'

export type Input = { seat: number; bytes?: Uint8Array }
type Frame = { seat: number; digest: string; projection?: string }
export type Entry = Input | Frame | { cut: number } | { random: number }

const encoder = new TextEncoder()

/**
 * Settings acknowledgements can arrive on either side of an AI update. They have no board or prompt
 * of their own but take the next message number. Compare the complete sequence of each seat's GRE
 * updates and decisions without that number. Keep state ids, prompt contents and hidden zones.
 */
export async function hostFrame(seat: number, bytes: Uint8Array): Promise<Frame | undefined> {
  const raw = { seat, digest: frameDigest(bytes) }
  try {
    const decoded = await decodeMessage('MatchServiceToClientMessage', bytes)
    const messages = decoded.greToClientEvent?.greToClientMessages
    if (!messages?.length) {
      return raw
    }
    const game = messages.flatMap(({ msgId: _number, ...message }) =>
      message.setSettingsResp ? [] : [message],
    )
    if (!game.length) {
      return undefined
    }
    return { ...raw, projection: frameDigest(encoder.encode(JSON.stringify(game))) }
  } catch {
    // An unknown frame must still match byte for byte.
    return raw
  }
}

/** A handshake or a settings change can reach a running engine between any two draws. */
async function answered(bytes: Uint8Array) {
  const message = await greInput(bytes)
  return (message?.respId ?? 0) > 0 && !message?.setSettingsReq
}

/** Each seat has its own frame stream. Their relative delivery order can vary across workers. */
export class HostReplay {
  private readonly received = new Map<number, Frame[]>()
  private waiting?: { seat: number; ready: () => void; busy: () => void; stop: () => void }

  frame(frame: Frame) {
    const frames = this.received.get(frame.seat) ?? []
    frames.push(frame)
    this.received.set(frame.seat, frames)
    if (this.waiting?.seat === frame.seat) {
      this.waiting.ready()
    }
  }

  busy() {
    this.waiting?.busy()
  }

  stop() {
    this.waiting?.stop()
  }

  /** Only busy marks accepted by the engine up to its busy cap can extend this deadline. */
  private async wait(seat: number, signal: AbortSignal) {
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>
      const finish = (error?: Error) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        this.waiting = undefined
        if (error) {
          reject(error)
        } else {
          resolve()
        }
      }
      const stop = () => finish(new Error('The engine stopped before the saved decision'))
      const busy = () => {
        clearTimeout(timer)
        timer = setTimeout(stop, BROWSER_RECOVERY_TIMEOUT_MS)
      }
      signal.addEventListener('abort', stop, { once: true })
      this.waiting = { seat, ready: () => finish(), busy, stop }
      busy()
    })
  }

  async replay(
    entries: Entry[],
    send: (op: Input) => Promise<number | undefined>,
    signal = new AbortController().signal,
  ) {
    let random: number | undefined
    let bytes: Uint8Array | undefined
    for (const entry of entries) {
      signal.throwIfAborted()
      if ('digest' in entry) {
        if (!this.received.get(entry.seat)?.length) {
          await this.wait(entry.seat, signal)
        }
        const next = this.received.get(entry.seat)?.shift()
        if (
          next?.digest !== entry.digest &&
          (!entry.projection || next?.projection !== entry.projection)
        ) {
          throw new Error('Restored game differs from the saved game')
        }
      } else if ('random' in entry) {
        if (entry.random !== random && bytes && (await answered(bytes))) {
          throw new Error('The restored random stream differs')
        }
      } else if ('seat' in entry) {
        bytes = entry.bytes
        random = await send(entry)
      }
    }
  }

  // The last committed input can have reached the engine after the last durable output.
  tail() {
    return [...this.received.values()].flat()
  }
}
