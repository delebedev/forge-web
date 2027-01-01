/** The page facts hidden time is measured from; the browser document by default. */
export type VisibilityPage = {
  hidden(): boolean
  now(): number
  onChange(listener: () => void): void
}

function documentPage(): VisibilityPage {
  const page = typeof document === 'undefined' ? null : document
  return {
    hidden: () => page?.visibilityState === 'hidden',
    now: () => performance.now(),
    onChange: (listener) => page?.addEventListener('visibilitychange', listener),
  }
}

/**
 * How long the page was hidden since the current browser attempt began, so a deadline that fired
 * in a hidden or frozen tab can be told apart from a stall in a visible one.
 */
export class AttemptVisibility {
  private hiddenMs = 0
  private hiddenSince: number | null = null
  private changedAt: number
  private readonly hiddenListeners = new Set<() => void>()
  private readonly changeListeners = new Set<() => void>()
  private readonly page: VisibilityPage

  constructor(page: VisibilityPage = documentPage()) {
    this.page = page
    this.changedAt = page.now()
    page.onChange(() => this.changed())
    this.reset()
  }

  /** A new attempt begins: its hidden time starts from zero. */
  reset(): void {
    this.hiddenMs = 0
    this.hiddenSince = this.page.hidden() ? this.page.now() : null
  }

  /** The attempt's total hidden time, and whether the page is hidden now. */
  snapshot(): { hiddenMs: number; hidden: boolean } {
    const hidden = this.page.hidden()
    const open = this.hiddenSince == null ? 0 : this.page.now() - this.hiddenSince
    return { hiddenMs: Math.max(0, Math.round(this.hiddenMs + open)), hidden }
  }

  /** Time since this document last changed visibility, independent of attempts. */
  visibilityAgeMs(): number {
    return this.page.now() - this.changedAt
  }

  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  /** Calls `listener` each time the page becomes hidden, until the returned function runs. */
  onHidden(listener: () => void): () => void {
    this.hiddenListeners.add(listener)
    return () => this.hiddenListeners.delete(listener)
  }

  private changed(): void {
    const now = this.page.now()
    if (this.page.hidden()) {
      const becameHidden = this.hiddenSince == null
      this.hiddenSince ??= now
      if (becameHidden) {
        this.changedAt = now
        this.changeListeners.forEach((listener) => listener())
        this.hiddenListeners.forEach((listener) => listener())
      }
    } else if (this.hiddenSince != null) {
      this.hiddenMs += now - this.hiddenSince
      this.hiddenSince = null
      this.changedAt = now
      this.changeListeners.forEach((listener) => listener())
    }
  }
}

export const attemptVisibility = new AttemptVisibility()
