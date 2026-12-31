/** How a page gets its connection to the relay back, at a table and in a draft pod. */
import { LOBBY_GRACE_MS } from '@contract/table-wire'

/** Longer than the relay's longest wait for a host, so the page hears from the relay how the table ended. */
const RETRY_FOR_MS = LOBBY_GRACE_MS + 60_000

/** Tries, not time: a page asleep in the background makes none, and still has them all when it wakes. */
export const triesEvery = (ms: number) => Math.ceil(RETRY_FOR_MS / ms)

/** How long the relay has to answer a page that came back into view. */
const ANSWER_MS = 10_000

/**
 * A phone can keep showing a connection as open that ended while the page slept. Each time the page comes
 * back into view, `ask` sends a ping to the other end, and `lost` runs if no answer comes.
 */
export class ReturnCheck {
  private timer?: ReturnType<typeof setTimeout>
  private readonly ask: () => boolean
  private readonly lost: () => void
  private readonly answerMs: number

  /** `ask` returns whether there was an open connection to ask on. */
  constructor(ask: () => boolean, lost: () => void, answerMs = ANSWER_MS) {
    this.answerMs = answerMs
    this.ask = ask
    this.lost = lost
  }

  start(): void {
    globalThis.document?.addEventListener('visibilitychange', this.changed)
  }

  /** The connection received data. */
  heard(): void {
    clearTimeout(this.timer)
  }

  stop(): void {
    this.heard()
    globalThis.document?.removeEventListener('visibilitychange', this.changed)
  }

  private readonly changed = () => {
    this.heard()
    if (document.visibilityState === 'visible' && this.ask()) {
      this.timer = setTimeout(this.lost, this.answerMs)
    }
  }
}
