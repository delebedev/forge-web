import { decodeMessage, encodeMessage } from '@engine/wire/gre-proto'
import { isReplayDecision, isReplayEnd } from '@engine/wire/gre-decisions'
import { FailureReason } from '@engine/generated/gre'
import { BROWSER_RECOVERY_TIMEOUT_MS, greInput } from './browser-match-recovery'
import { frameDigest } from './frame-chain'
import { HostRestoreError } from './host-restore-progress'

export type Input = { seat: number; bytes?: Uint8Array }
type Frame = {
  seat: number
  digest: string
  projection?: string
  messageIds?: number[]
  decision?: number
  terminal?: true
  staleAnswers?: number[]
}
export type Entry = Input | Frame | { cut: number } | { random: number }

const encoder = new TextEncoder()

/**
 * Settings acknowledgements can arrive on either side of an AI update. They have no board or prompt
 * of their own but take the next message number. Compare the complete sequence of each seat's GRE
 * updates and decisions without that number. Keep state ids, prompt contents and hidden zones.
 */
export async function hostFrame(
  seat: number,
  bytes: Uint8Array,
  verifying = false,
): Promise<Frame | undefined> {
  const raw = { seat, digest: frameDigest(bytes) }
  try {
    const decoded = await decodeMessage('MatchServiceToClientMessage', bytes)
    const messages = decoded.greToClientEvent?.greToClientMessages
    if (!messages?.length) {
      return raw
    }
    const game = messages.filter((message) => !message.setSettingsResp)
    if (!game.length) {
      return undefined
    }
    const decision = verifying
      ? game.reduce(
          (latest, message) =>
            isReplayDecision(message) ? Math.max(latest, message.msgId ?? 0) : latest,
          0,
        )
      : 0
    const staleAnswers = verifying
      ? game.flatMap(({ illegalRequestMessage: refusal }) =>
          refusal?.reason === FailureReason.ReqRespMismatch && refusal.invalidMessage?.respId
            ? [refusal.invalidMessage.respId]
            : [],
        )
      : []
    const projection = game.map(({ msgId: _number, ...message }) => {
      // An illegal request echoes the player's whole answer, including the remapped number.
      // Only this decoded comparison drops it. The saved input and refusal reason stay intact.
      delete message.illegalRequestMessage?.invalidMessage?.respId
      return message
    })
    return {
      ...raw,
      projection: frameDigest(encoder.encode(JSON.stringify(projection))),
      messageIds: game.map((message) => message.msgId ?? 0),
      // Only rebuilt frames need the witness. The saved format stays unchanged.
      ...(decision && { decision }),
      ...(verifying && game.some(isReplayEnd) && { terminal: true as const }),
      ...(staleAnswers.length && { staleAnswers }),
    }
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
  private waiting?: {
    accepts: (frame: Frame) => boolean
    ready: () => void
    busy: () => void
    stop: () => void
  }
  private readonly lastDecision = new Map<number, number>()
  private terminal = false
  private pendingAnswers: { seat: number; id: number }[] = []

  frame(frame: Frame) {
    const frames = this.received.get(frame.seat) ?? []
    frames.push(frame)
    this.received.set(frame.seat, frames)
    const previousDecision = this.lastDecision.get(frame.seat) ?? 0
    if (frame.decision && frame.decision > previousDecision) {
      this.lastDecision.set(frame.seat, frame.decision)
    }
    this.terminal ||= !!frame.terminal
    if (this.terminal) {
      this.pendingAnswers.length = 0
    } else {
      // Message IDs are per seat. On another seat a newly emitted decision
      // can have a smaller ID than the prompt we just answered.
      const decision = frame.decision ?? 0
      if (decision > previousDecision) {
        this.pendingAnswers = this.pendingAnswers.filter(
          (answer) => answer.seat === frame.seat && answer.id >= decision,
        )
      }
      for (const id of frame.staleAnswers ?? []) {
        const index = this.pendingAnswers.findIndex(
          (answer) => answer.seat === frame.seat && answer.id === id,
        )
        if (index !== -1) {
          this.pendingAnswers.splice(index, 1)
        }
      }
    }
    if (this.waiting?.accepts(frame)) {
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
  private async wait(accepts: (frame: Frame) => boolean, signal: AbortSignal) {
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
      const stop = () =>
        finish(
          new HostRestoreError('engine-failed', 'The engine stopped before the saved decision'),
        )
      const busy = () => {
        clearTimeout(timer)
        timer = setTimeout(
          () =>
            finish(
              new HostRestoreError(
                'replay-timeout',
                'The engine stopped before the saved decision',
              ),
            ),
          BROWSER_RECOVERY_TIMEOUT_MS,
        )
      }
      signal.addEventListener('abort', stop, { once: true })
      this.waiting = { accepts, ready: () => finish(), busy, stop }
      busy()
    })
  }

  // Only matched projections establish a correspondence. Message numbers belong to one seat.
  private readonly renumbered = new Map<number, Map<number, number>>()

  private matchFrame(saved: Frame, actual: Frame | undefined) {
    if (
      !actual ||
      (actual.digest !== saved.digest &&
        (!saved.projection || actual.projection !== saved.projection))
    ) {
      throw new HostRestoreError('state-differs', 'Restored game differs from the saved game')
    }
    saved.messageIds?.forEach((before, index) => {
      const after = actual.messageIds?.[index]
      if (before === after) {
        this.renumbered.get(saved.seat)?.delete(before)
      } else {
        if (!before || !after) {
          throw new HostRestoreError('state-differs', 'Restored message identity is missing')
        }
        const ids = this.renumbered.get(saved.seat) ?? new Map<number, number>()
        ids.set(before, after)
        this.renumbered.set(saved.seat, ids)
      }
    })
  }

  private async replayInput(input: Input): Promise<Input> {
    const ids = this.renumbered.get(input.seat)
    if (!ids?.size || !input.bytes) {
      return input
    }
    const answer = await greInput(input.bytes)
    if (!answer?.respId || answer.setSettingsReq) {
      return input
    }
    const respId = ids.get(answer.respId)
    if (!respId) {
      return input
    }
    const envelope = await decodeMessage('ClientToMatchServiceMessage', input.bytes)
    const payload = await encodeMessage('ClientToGREMessage', { ...answer, respId })
    return {
      seat: input.seat,
      bytes: await encodeMessage('ClientToMatchServiceMessage', { ...envelope, payload }),
    }
  }

  async replay(
    entries: Entry[],
    send: (op: Input) => Promise<number | undefined>,
    signal = new AbortController().signal,
  ) {
    let decision = false
    let random: number | undefined
    let bytes: Uint8Array | undefined
    for (const entry of entries) {
      signal.throwIfAborted()
      if ('digest' in entry) {
        if (!this.received.get(entry.seat)?.length) {
          await this.wait((frame) => frame.seat === entry.seat, signal)
        }
        const actual = this.received.get(entry.seat)?.shift()
        this.matchFrame(entry, actual)
        decision ||= !!actual?.decision
      } else if ('random' in entry) {
        if (entry.random !== random && bytes && (await answered(bytes))) {
          throw new HostRestoreError('random-differs', 'The restored random stream differs')
        }
      } else if ('seat' in entry) {
        // A logged input can be the last durable entry; an unlogged successor is not verified.
        decision = false
        bytes = entry.bytes
        const input = await this.replayInput(entry)
        const answer = input.bytes && (await greInput(input.bytes))
        if (
          answer?.respId &&
          !answer.setSettingsReq &&
          !this.terminal &&
          (this.lastDecision.get(input.seat) ?? 0) <= answer.respId
        ) {
          this.pendingAnswers.push({ seat: input.seat, id: answer.respId })
        }
        random = await send(input)
      }
    }
    return decision
  }

  async settle(signal: AbortSignal) {
    if (this.pendingAnswers.length) {
      await this.wait(() => !this.pendingAnswers.length, signal)
    }
  }

  // The last committed input can have reached the engine after the last durable output.
  tail() {
    return [...this.received.values()]
      .flat()
      .map(
        ({ decision: _verification, terminal: _terminal, staleAnswers: _stale, ...frame }) => frame,
      )
  }
}
