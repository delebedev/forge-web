import type { BrowserFailureOperation } from '@shared/observability/analytics'

/**
 * A deadline timer that fires this much later than due ran in a suspended host (a background tab,
 * a sleeping laptop): the deadline starts again instead of failing.
 */
export const MAX_HOST_TIMER_LATENESS_MS = 30_000
// Download progress can extend a command to this multiple of its own timeout, measured from
// the start of execution, so a trickling connection cannot hold a command open forever.
const DOWNLOAD_PROGRESS_CEILING = 3
const MAX_REPORTED_DURATION_MS = 300_000

type PendingCommand = {
  operation: BrowserFailureOperation
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  timer: ReturnType<typeof setTimeout> | null
  enqueuedAt: number
  startedAt: number | null
  deadlineAt: number
  /** Whether the armed deadline is the ceiling download progress cannot pass. */
  capped: boolean
  started: boolean
  queueDurationMs: number | null
  /** How long compile progress has held `initialize` open; the download ceiling excludes it. */
  compileMs: number
}

export type BrowserCommandTimeout = {
  commandId: number
  operation: BrowserFailureOperation
  phase: 'dispatch' | 'execution'
  /** Which deadline fired: the idle timeout, or the ceiling download progress cannot pass. */
  deadline: 'idle' | 'ceiling'
  queueDurationMs: number
  timerLatenessMs: number
}

type BrowserCommandTrackerOptions = {
  timeoutFor: (operation: BrowserFailureOperation) => number
  /** How far download progress may stretch a command from its start; unset, the default below. */
  ceilingFor?: (operation: BrowserFailureOperation) => number | undefined
  onTimeout: (timeout: BrowserCommandTimeout) => void
}

/** Tracks the serial command lane and independent, best-effort metadata deadlines. */
export class BrowserCommandTracker {
  private readonly pending = new Map<number, PendingCommand>()
  private nextId = 0
  private activeId: number | null = null
  private readonly timeoutFor: BrowserCommandTrackerOptions['timeoutFor']
  private readonly ceilingFor: BrowserCommandTrackerOptions['ceilingFor']
  private readonly onTimeout: BrowserCommandTrackerOptions['onTimeout']

  constructor(options: BrowserCommandTrackerOptions) {
    this.timeoutFor = options.timeoutFor
    this.ceilingFor = options.ceilingFor
    this.onTimeout = options.onTimeout
  }

  enqueue(operation: BrowserFailureOperation): { id: number; promise: Promise<unknown> } {
    const id = ++this.nextId
    let resolve!: (value: unknown) => void
    let reject!: (reason: Error) => void
    const promise = new Promise<unknown>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise
      reject = rejectPromise
    })
    const command: PendingCommand = {
      operation,
      resolve,
      reject,
      timer: null,
      enqueuedAt: Date.now(),
      startedAt: null,
      deadlineAt: 0,
      capped: false,
      started: false,
      queueDurationMs: null,
      compileMs: 0,
    }
    this.pending.set(id, command)
    if (operation === 'metadata' || (this.activeId == null && this.firstWaitingId() === id)) {
      this.arm(id, command, 'dispatch')
    }
    return { id, promise }
  }

  started(id: number, queueDurationMs: unknown): void {
    const command = this.pending.get(id)
    if (!command || command.started) {
      return
    }
    this.clearTimer(command)
    command.started = true
    command.startedAt = Date.now()
    command.queueDurationMs = boundedDuration(queueDurationMs)
    if (command.operation !== 'metadata') {
      this.activeId = id
    }
    this.arm(id, command, 'execution')
  }

  /** A retained worker still serializes metadata. A start makes progress through that queue. */
  legacyMetadataStarted(): void {
    const id = this.activeId === null ? this.firstWaitingId() : null
    const command = id === null ? undefined : this.pending.get(id)
    if (id !== null && command) {
      this.clearTimer(command)
      this.arm(id, command, 'dispatch')
    }
  }

  resolve(id: number, value: unknown): void {
    const command = this.finish(id)
    command?.resolve(value)
  }

  /** A newer game state restarts an executing send's deadline. */
  progress(): void {
    const id = this.activeId
    const command = id == null ? undefined : this.pending.get(id)
    if (id != null && command?.started && command.operation === 'send') {
      this.clearTimer(command)
      this.arm(id, command, 'execution')
    }
  }

  /**
   * A busy mark from an engine still working inside the executing command restarts its idle
   * deadline. `initialize` keeps its download ceiling instead. Only ever extends.
   */
  busy(): void {
    const id = this.activeId
    const command = id == null ? undefined : this.pending.get(id)
    if (id == null || !command?.started || command.operation === 'initialize') {
      return
    }
    const timeoutMs = this.timeoutFor(command.operation)
    if (Date.now() + timeoutMs <= command.deadlineAt) {
      return
    }
    this.clearTimer(command)
    this.arm(id, command, 'execution')
  }

  /**
   * Worker download bytes restart the executing command's deadline, never past its ceiling
   * (by default DOWNLOAD_PROGRESS_CEILING times its timeout) from the start of execution.
   */
  downloadProgress(): void {
    const id = this.activeId
    const command = id == null ? undefined : this.pending.get(id)
    if (id == null || !command?.started || command.startedAt == null) {
      return
    }
    const ceilingAt =
      command.startedAt +
      command.compileMs +
      (this.ceilingFor?.(command.operation) ??
        this.timeoutFor(command.operation) * DOWNLOAD_PROGRESS_CEILING)
    this.extend(id, command, ceilingAt)
  }

  /**
   * A worker still compiling the verified module, since `compileStartedAt`, restarts
   * `initialize`'s idle deadline, never past `ceilingAt`. The compile has its own limit, so the
   * download ceiling neither applies to it nor counts its time.
   */
  compileProgress(compileStartedAt: number, ceilingAt: number): void {
    const id = this.activeId
    const command = id == null ? undefined : this.pending.get(id)
    if (id != null && command?.started && command.operation === 'initialize') {
      command.compileMs = Math.max(command.compileMs, Date.now() - compileStartedAt)
      this.extend(id, command, ceilingAt)
    }
  }

  private extend(id: number, command: PendingCommand, ceilingAt: number): void {
    const now = Date.now()
    const deadlineAt = Math.min(now + this.timeoutFor(command.operation), ceilingAt)
    // Only ever extends: a send's game-state progress may already hold a later deadline.
    if (deadlineAt <= command.deadlineAt) {
      return
    }
    this.clearTimer(command)
    this.arm(id, command, 'execution', deadlineAt - now, deadlineAt === ceilingAt)
  }

  reject(id: number, error: Error): void {
    const command = this.finish(id)
    command?.reject(error)
  }

  rejectAll(error: Error): void {
    for (const command of this.pending.values()) {
      this.clearTimer(command)
      command.reject(error)
    }
    this.pending.clear()
    this.activeId = null
  }

  /** The command the worker is executing, if any. */
  activeOperation(): BrowserFailureOperation | null {
    return this.activeId == null ? null : this.operation(this.activeId)
  }

  operation(id: number): BrowserFailureOperation | null {
    return this.pending.get(id)?.operation ?? null
  }

  private finish(id: number): PendingCommand | null {
    const command = this.pending.get(id)
    if (!command) {
      return null
    }
    this.pending.delete(id)
    this.clearTimer(command)
    if (this.activeId === id) {
      this.activeId = null
    }
    this.armNextDispatch()
    return command
  }

  private armNextDispatch(): void {
    if (this.activeId != null) {
      return
    }
    const id = this.firstWaitingId()
    if (id == null) {
      return
    }
    const command = this.pending.get(id)
    if (command && !command.timer) {
      this.arm(id, command, 'dispatch')
    }
  }

  private firstWaitingId(): number | null {
    for (const [id, command] of this.pending) {
      if (!command.started && command.operation !== 'metadata') {
        return id
      }
    }
    return null
  }

  private arm(
    id: number,
    command: PendingCommand,
    phase: 'dispatch' | 'execution',
    timeoutMs = this.timeoutFor(command.operation),
    capped = false,
  ): void {
    const armedAt = Date.now()
    command.deadlineAt = armedAt + timeoutMs
    command.capped = capped
    command.timer = setTimeout(() => {
      if (this.pending.get(id) !== command) {
        return
      }
      const lateness = Date.now() - armedAt - timeoutMs
      if (lateness > MAX_HOST_TIMER_LATENESS_MS) {
        command.timer = null
        this.arm(id, command, phase, undefined, command.capped)
        return
      }
      this.onTimeout({
        commandId: id,
        operation: command.operation,
        phase,
        deadline: command.capped ? 'ceiling' : 'idle',
        queueDurationMs:
          command.queueDurationMs ??
          Math.max(0, Math.min(Date.now() - command.enqueuedAt, timeoutMs)),
        timerLatenessMs: Math.max(0, Math.min(lateness, MAX_HOST_TIMER_LATENESS_MS)),
      })
    }, timeoutMs)
  }

  private clearTimer(command: PendingCommand): void {
    if (command.timer) {
      clearTimeout(command.timer)
      command.timer = null
    }
  }
}

function boundedDuration(value: unknown): number | null {
  const duration = Number(value)
  return Number.isFinite(duration)
    ? Math.max(0, Math.min(Math.round(duration), MAX_REPORTED_DURATION_MS))
    : null
}
