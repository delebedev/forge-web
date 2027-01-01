// Bound the queue even if one module call never answers.
const MAX_WAITING = 8

/** One catalog call at a time, with no dependency from the gameplay queue. */
export class MetadataLane<T extends { id?: number }> {
  private readonly waiting = new Map<T, number>()
  private readonly answer: (command: T, queueDurationMs: number) => Promise<void>
  private ready = false
  running = false

  constructor(answer: (command: T, queueDurationMs: number) => Promise<void>) {
    this.answer = answer
  }

  setReady(ready: boolean) {
    this.ready = ready
    void this.drain()
  }

  add(command: T): boolean {
    if (this.waiting.size >= MAX_WAITING) {
      return false
    }
    this.waiting.set(command, performance.now())
    void this.drain()
    return true
  }

  cancel(id: unknown) {
    for (const command of this.waiting.keys()) {
      if (command.id === id) {
        this.waiting.delete(command)
        return
      }
    }
  }

  private async drain() {
    const next = this.waiting.entries().next().value
    if (this.running || !this.ready || !next) {
      return
    }
    const [command, enqueuedAt] = next
    this.waiting.delete(command)
    this.running = true
    try {
      await this.answer(command, Math.max(0, Math.round(performance.now() - enqueuedAt)))
    } finally {
      this.running = false
      void this.drain()
    }
  }
}
