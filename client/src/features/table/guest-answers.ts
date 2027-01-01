const RECEIPT_MS = 5_000

export type AnswerIssue = 'refused' | 'unconfirmed'

/** At most one deadline for the current board. Rejoin never repeats the answer. */
export class GuestAnswers {
  private serial = 0
  private pending?: { id: number; answerTo: number; since: number; page?: Document }
  private timer?: ReturnType<typeof setTimeout>
  private readonly rejoin: () => void
  private readonly report: (issue: AnswerIssue, waitMs?: number) => void
  private readonly nearbyGraceMs: () => number

  constructor(
    rejoin: () => void,
    report: (issue: AnswerIssue, waitMs?: number) => void,
    nearbyGraceMs: () => number,
  ) {
    this.rejoin = rejoin
    this.report = report
    this.nearbyGraceMs = nearbyGraceMs
  }

  send(confirm: boolean, answerTo: number, deliver: (answer?: number) => boolean): void | false {
    const id = confirm ? (this.serial = (this.serial % 0xffffffff) + 1) : undefined
    if (!deliver(id)) {
      this.report('refused')
      return false
    }
    if (id === undefined) {
      return
    }
    this.clear()
    const page = globalThis.document
    this.pending = { id, answerTo, since: performance.now(), page }
    page?.addEventListener('visibilitychange', this.arm)
    this.arm()
  }

  received(id: number) {
    if (this.pending?.id === id) {
      this.clear()
    }
  }

  advanced(decision: () => number | undefined) {
    const answerTo = this.pending?.answerTo
    // Do not disconnect a usable successor board if only the receipt was lost.
    if (answerTo && (decision() ?? 0) > answerTo) {
      this.clear()
    }
  }

  interrupted() {
    const pending = this.pending
    if (pending) {
      this.clear()
      this.report('unconfirmed', Math.max(0, Math.round(performance.now() - pending.since)))
    }
  }

  clear() {
    clearTimeout(this.timer)
    this.pending?.page?.removeEventListener('visibilitychange', this.arm)
    this.pending = undefined
  }

  private arm = () => {
    clearTimeout(this.timer)
    const pending = this.pending
    // Allow a full foreground window for a receipt queued while this tab was asleep.
    if (pending && pending.page?.visibilityState !== 'hidden') {
      const grace = this.nearbyGraceMs()
      this.timer = setTimeout(() => {
        if (this.pending !== pending || pending.page?.visibilityState === 'hidden') {
          return
        }
        if (this.nearbyGraceMs() > grace) {
          // This connection started switching to Nearby while the answer was outstanding.
          this.arm()
          return
        }
        this.interrupted()
        this.rejoin()
      }, RECEIPT_MS + grace)
    }
  }
}
