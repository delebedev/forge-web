/**
 * Gives a new feature to a share of browsers first (docs/feature-gates.md). The code says which gates
 * exist and who may have them, our server says the share, and a hash of this browser's random id
 * picks. The page answers once, at its first draw. After that a gate can only be stopped. A game needs no
 * first draw: a gate that was not on goes by the server's first answer for the games after it.
 */
import { deviceClass, geckoBrowser } from '@engine/worker/browser-runtime'
import { GATES, type Gate, type GateAnswer, type GateName } from '@contract/feature-gates'
import { localStore, type PageStorage } from '@shared/browser-storage'
import { deviceId, deviceIdOrigin } from '@shared/device-id'
import { analyticsTraffic } from '@shared/observability/analytics'

/** The last shares this browser got. */
const SAVED_KEY = 'forge.gates'
/** A person's own setting for one gate: `on` or `off`. */
const OWN_KEY = 'forge.gate.'
/** Checks closer together than this reuse the last answer. */
const CHECK_INTERVAL_MS = 60_000
/** A game start waits this long for an answer, as it does for the release check. */
const GAME_WAIT_MS = 3000

/** Which browsers may have a gate at all. A gate without a rule is open to every browser. */
const ALLOWED: Partial<Record<GateName, () => boolean>> = {
  // Tablets lost more copied games, phones are unmeasured, and Firefox stands still for seconds at each copy.
  match_copies_3: () => deviceClass() === 'desktop' && !geckoBrowser(),
}

/** The shares as they came. An entry that is no share counts as a missing one. */
type Shares = Readonly<Record<string, unknown>>

type Answer = {
  on: boolean
  /** Only while the gate is being rolled out to browsers like this one. */
  sent?: GateAnswer
}

/** The gates of one page, or of one game. It never changes: a stop makes a new one. */
export class GateAnswers<Name extends string> {
  private readonly answers: ReadonlyMap<Name, Answer>

  constructor(answers: ReadonlyMap<Name, Answer> = new Map()) {
    this.answers = answers
  }

  isOn(name: Name): boolean {
    return this.answers.get(name)?.on === true
  }

  /** What an event carries where people meet the feature, or would have. */
  field(name: Name): Record<string, GateAnswer> {
    const sent = this.answers.get(name)?.sent
    return sent ? { [`gate_${name}`]: sent } : {}
  }

  /** What our health messages and the match marker carry: nothing when there is nothing to say. */
  message(): { gates?: Record<string, GateAnswer> } {
    const sent = [...this.answers].flatMap(([name, answer]) =>
      answer.sent ? [[name, answer.sent] as const] : [],
    )
    return sent.length ? { gates: Object.fromEntries(sent) } : {}
  }

  /** These answers where they are on, and the others elsewhere. */
  orElse(others: GateAnswers<Name>): GateAnswers<Name> {
    return new GateAnswers(
      new Map([...others.answers, ...[...this.answers].filter(([, { on }]) => on)]),
    )
  }

  without(stopped: ReadonlySet<Name>): GateAnswers<Name> {
    return new GateAnswers(new Map([...this.answers].filter(([name]) => !stopped.has(name))))
  }
}

/** This browser's number for a gate, 0 to 99, the same on every visit. */
export function gatePick(gate: string, device: string): number {
  // FNV-1a with a final mix, so that close names and ids still land far apart.
  let hash = 0x811c9dc5
  for (const char of `${gate}:${device}`) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193)
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  return ((hash ^ (hash >>> 16)) >>> 0) % 100
}

function asShares(body: unknown): Shares | null {
  return body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Shares) : null
}

function parsed(text: string | null): Shares | null {
  try {
    return text === null ? null : asShares(JSON.parse(text))
  } catch {
    return null
  }
}

const isShare = (entry: unknown): entry is number =>
  Number.isInteger(entry) && (entry as number) >= 0 && (entry as number) <= 100

export type FeatureGatesDeps<Name extends string> = {
  gates: Readonly<Record<Name, Gate>>
  allowed: Partial<Record<Name, () => boolean>>
  /** The answer's text; null from a server that does not know gates. Rejects when the site does not answer. */
  fetchShares: () => Promise<string | null>
  storage: PageStorage
  /** This browser's random id; null when it cannot keep one. */
  device: () => string | null
  smoke: () => boolean
  now: () => number
}

export class FeatureGates<Name extends string> {
  /** Null until the server answered this page. */
  private shares: Shares | null = null
  private page: GateAnswers<Name> | null = null
  /** What games get where the page answered before the server. It never changes either. */
  private play: GateAnswers<Name> | null = null
  private early = false
  private latestGame: GateAnswers<Name> | null = null
  private readonly games = new Map<string, GateAnswers<Name>>()
  /** Stops this page heard. They hold until it closes, whatever the server says later. */
  private readonly stopped = new Set<Name>()
  private pending: Promise<void> | null = null
  private askedAt = Number.NEGATIVE_INFINITY
  private requests = 0
  /** The latest request that was answered: an older answer that comes after it only brings its stops. */
  private answered = 0
  private readonly names: Name[]
  private readonly listeners = new Set<() => void>()
  private readonly deps: FeatureGatesDeps<Name>

  constructor(deps: FeatureGatesDeps<Name>) {
    this.deps = deps
    this.names = Object.keys(deps.gates) as Name[]
  }

  /** The page loads: asks for the shares, and nothing waits for it. */
  start(): void {
    if (this.names.length && !this.deps.smoke()) {
      void this.ask()
    }
  }

  /** The first draw: this page's answers, from what it knows by now. */
  settle(): GateAnswers<Name> {
    if (!this.page) {
      this.early = this.shares === null
      this.page = this.decide()
    }
    return this.page
  }

  /** The answers a game would start with now. */
  nextGame(): GateAnswers<Name> {
    const page = this.settle()
    if (this.early && this.shares) {
      this.early = false
      this.play = page.orElse(this.decide())
    }
    return this.play ?? page
  }

  isOn(name: Name): boolean {
    return this.settle().isOn(name)
  }

  field(name: Name): Record<string, GateAnswer> {
    return this.settle().field(name)
  }

  /** For an error report, which must not settle the answers before the first draw. */
  tags(): Record<string, GateAnswer> {
    const answers = this.latestGame ?? this.page
    return Object.assign(
      {},
      ...this.names.map((name) =>
        answers?.isOn(name) ? { [`gate_${name}`]: 'on' } : answers?.field(name),
      ),
    )
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** An open page asks whether a gate it has was stopped. The page itself changes only in `applyStops`. */
  async check(force = false): Promise<void> {
    if (
      (this.mayPlay() || this.names.some((name) => this.observationShare(name) !== undefined)) &&
      (force || this.deps.now() - this.askedAt >= CHECK_INTERVAL_MS)
    ) {
      await this.ask()
    }
  }

  /** The current configured share if this browser is selected. No wait, override, or event tag. */
  observationShare(name: Name): number | undefined {
    if (!this.deps.gates[name].background || !this.allows(name)) {
      return
    }
    const shares = this.shares ?? parsed(this.deps.storage.getItem(SAVED_KEY))
    const share = shares && Object.hasOwn(shares, name) ? shares[name] : undefined
    if (!isShare(share) || share === 0) {
      return
    }
    const device = this.device()
    return device !== null && gatePick(name, device) < share ? share : undefined
  }

  /** A move to another page: turns off what this page heard was stopped. */
  applyStops(): void {
    this.play = this.play?.without(this.stopped) ?? null
    this.latestGame = this.latestGame?.without(this.stopped) ?? null
    const page = this.settle()
    if ([...this.stopped].some((name) => page.isOn(name))) {
      this.page = page.without(this.stopped)
      for (const listener of this.listeners) {
        listener()
      }
    }
  }

  /**
   * Before a game starts or resumes: asks once more, if it would have a gate on or the share is still
   * unknown, and fixes the answers.
   */
  async beforeGame(game: string | undefined): Promise<void> {
    this.applyStops()
    if (this.mayPlay()) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const enough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, GAME_WAIT_MS)
      })
      await Promise.race([this.request(), enough])
      clearTimeout(timer)
    }
    this.startGame(game)
  }

  /** Fixes the answers of a game from what this page knows now, without asking. */
  startGame(game: string | undefined): void {
    this.applyStops()
    if (game) {
      this.latestGame = this.nextGame()
      this.games.set(game, this.latestGame)
    }
  }

  /** The answers a game started with, by its `statsId`. None on a page that does not run it. */
  forGame(game: string | undefined): GateAnswers<Name> {
    return (game && this.games.get(game)) || new GateAnswers()
  }

  /** A gate is on, or could be once the server answers this page. */
  private mayPlay(): boolean {
    const game = this.nextGame()
    const open = this.shares === null && this.device() !== null
    return this.names.some(
      (name) =>
        !this.deps.gates[name].background &&
        (game.isOn(name) || (open && this.allows(name) && this.own(name) === null)),
    )
  }

  private device(): string | null {
    return this.names.length && !this.deps.smoke() ? this.deps.device() : null
  }

  private allows(name: Name): boolean {
    return this.deps.allowed[name]?.() !== false && !this.stopped.has(name)
  }

  private own(name: Name): 'on' | 'off' | null {
    const own = this.deps.storage.getItem(OWN_KEY + name)
    return own === 'on' || own === 'off' ? own : null
  }

  private decide(): GateAnswers<Name> {
    const device = this.device()
    if (device === null) {
      return new GateAnswers()
    }
    const shares = this.shares ?? parsed(this.deps.storage.getItem(SAVED_KEY))
    return new GateAnswers(
      new Map(
        this.names
          .filter((name) => !this.deps.gates[name].background)
          .map((name) => [name, this.decideOne(name, shares, device)]),
      ),
    )
  }

  private decideOne(name: Name, shares: Shares | null, device: string): Answer {
    const share = shares && Object.hasOwn(shares, name) ? shares[name] : undefined
    if (!this.allows(name) || share === 0) {
      return { on: false }
    }
    const own = this.own(name)
    if (own) {
      return { on: own === 'on' }
    }
    if (!shares) {
      return { on: false, sent: 'late' }
    }
    if (!isShare(share)) {
      return { on: false }
    }
    const on = gatePick(name, device) < share
    return { on, ...(share < 100 && { sent: on ? 'on' : 'off' }) }
  }

  private ask(): Promise<void> {
    this.pending ??= this.request().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  /** A game start does not wait for a request that may have been stuck for a while already. */
  private request(): Promise<void> {
    this.askedAt = this.deps.now()
    const turn = ++this.requests
    return (
      this.deps
        .fetchShares()
        .then((text) => this.keep(parsed(text) ?? {}, turn))
        // The site did not answer: the last answer stands.
        .catch(() => undefined)
    )
  }

  /** An answer without shares comes here as an empty one, so the next visit knows that nothing is on. */
  private keep(shares: Shares, turn: number): void {
    for (const name of this.names.filter((known) => shares[known] === 0)) {
      this.stopped.add(name)
    }
    if (turn < this.answered) {
      return
    }
    this.answered = turn
    this.shares = shares
    const { storage } = this.deps
    // A refused write would live on in this page and keep it from taking a new release.
    if (!storage.setItem(SAVED_KEY, JSON.stringify(shares))) {
      storage.removeItem(SAVED_KEY)
    }
  }
}

/** What this site gives its gates. */
export const SITE: FeatureGatesDeps<GateName> = {
  gates: GATES,
  allowed: ALLOWED,
  fetchShares: async () => {
    // Long enough for a slow first visit to have the answer by the next one.
    const response = await fetch('/api/gates', {
      credentials: 'omit',
      cache: 'no-cache',
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok && response.status !== 404) {
      throw new Error(`Feature gates: HTTP ${response.status}`)
    }
    return response.ok ? response.text() : null
  },
  storage: localStore,
  device: () => (deviceIdOrigin().storage === 'persistent' ? deviceId() : null),
  smoke: () => analyticsTraffic() === 'smoke',
  now: () => Date.now(),
}

export const featureGates = new FeatureGates(SITE)
