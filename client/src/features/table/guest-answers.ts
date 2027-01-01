const RECEIPT_MS = 5_000

export type AnswerIssue = 'refused' | 'unconfirmed'

/** At most one deadline for the current board. Rejoin never repeats the answer. */
export class GuestAnswers {
  private serial = 0
  private pending?: { id: number; since: number; page?: Document }
  private timer?: ReturnType<typeof setTimeout>
  private readonly rejoin: () => void
  private readonly report: (issue: AnswerIssue, waitMs?: number) => void

  constructor(rejoin: () => void, report: (issue: AnswerIssue, waitMs?: number) => void) {
    this.rejoin = rejoin
    this.report = report
  }

  send(confirm: boolean, deliver: (answer?: number) => boolean): void | false {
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
    this.pending = { id, since: performance.now(), page }
    page?.addEventListener('visibilitychange', this.arm)
    this.arm()
  }

  received(id: number) {
    if (this.pending?.id === id) {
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
      this.timer = setTimeout(() => {
        if (this.pending !== pending || pending.page?.visibilityState === 'hidden') {
          return
        }
        this.interrupted()
        this.rejoin()
      }, RECEIPT_MS)
    }
  }
}
