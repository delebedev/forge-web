/**
 * Gives a new feature to a share of browsers first (docs/feature-gates.md). The code says which gates
 * exist and who may have them, `/switches.json` says the share, and a hash of this browser's random
 * id picks. The page answers once, at its first draw. After that a gate can only be stopped.
 */
import { GATES, type Gate, type GateAnswer, type GateName } from '@contract/feature-gates'
import { localStore, type PageStorage } from '@shared/browser-storage'
import { deviceId, deviceIdOrigin } from '@shared/device-id'
import { analyticsTraffic } from '@shared/observability/analytics'

/** No release writes this file, so it can change without one. */
const SWITCHES_PATH = '/switches.json'
/** The last file this browser got. */
const SAVED_KEY = 'forge.gates'
/** A person's own setting for one gate: `on` or `off`. */
const OWN_KEY = 'forge.gate.'
/** Checks closer together than this reuse the last answer. */
const CHECK_INTERVAL_MS = 60_000
/** A game start waits this long for an answer, as it does for the release check. */
const GAME_WAIT_MS = 3000

/** Which browsers may have a gate at all. A gate without a rule is open to every browser. */
const ALLOWED: Partial<Record<GateName, () => boolean>> = {}

/** The file as it came. A gate's entry counts only if it is a share or a stop. */
type Switches = Readonly<Record<string, unknown>>

type Answer = {
  on: boolean
  /** Only while the gate is being rolled out to browsers like this one. */
  field?: GateAnswer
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

function switches(body: unknown): Switches | null {
  return body !== null && typeof body === 'object' && !Array.isArray(body)
    ? (body as Switches)
    : null
}

function parsed(text: string | null): Switches | null {
  try {
    return text === null ? null : switches(JSON.parse(text))
  } catch {
    return null
  }
}

const isShare = (entry: unknown): entry is number =>
  Number.isInteger(entry) && (entry as number) >= 0 && (entry as number) <= 100

export type FeatureGatesDeps<Name extends string> = {
  gates: Readonly<Record<Name, Gate>>
  allowed: Partial<Record<Name, () => boolean>>
  /** The file's text; null when there is no such file. Rejects when the site does not answer. */
  fetchSwitches: () => Promise<string | null>
  storage: PageStorage
  /** This browser's random id; null when it cannot keep one. */
  device: () => string | null
  smoke: () => boolean
  now: () => number
}

export class FeatureGates<Name extends string> {
  /** Null until this page load got the file. */
  private file: Switches | null = null
  private answers: Map<Name, Answer> | null = null
  private pending: Promise<void> | null = null
  private askedAt = Number.NEGATIVE_INFINITY
  private readonly names: Name[]
  private readonly listeners = new Set<() => void>()
  private readonly deps: FeatureGatesDeps<Name>

  constructor(deps: FeatureGatesDeps<Name>) {
    this.deps = deps
    this.names = Object.keys(deps.gates) as Name[]
  }

  /** The page loads: asks for the file, and nothing waits for it. */
  start(): void {
    if (this.names.length && !this.deps.smoke()) {
      void this.ask()
    }
  }

  /** The first draw: this page's answers, from what it knows by now. */
  settle(): void {
    this.answers ??= this.decide()
  }

  isOn(name: Name): boolean {
    return this.answer(name).on
  }

  /** What an event carries where people meet the feature, or would have. */
  field(name: Name): Record<string, GateAnswer> {
    const { field } = this.answer(name)
    return field ? { [`gate_${name}`]: field } : {}
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** An open page asks whether a gate it has was stopped. Nothing changes until `applyStops`. */
  async check(force = false): Promise<void> {
    if (this.running().length && (force || this.deps.now() - this.askedAt >= CHECK_INTERVAL_MS)) {
      await this.ask()
    }
  }

  /** A move to another page: turns off what the file is known to have stopped. */
  applyStops(): void {
    const stopped = this.running().filter((name) => this.file?.[name] === 'off')
    for (const name of stopped) {
      this.answers!.set(name, { on: false })
    }
    if (stopped.length) {
      for (const listener of this.listeners) {
        listener()
      }
    }
  }

  /** A game starts. It waits only if this page has a gate that changes games. */
  async beforeGame(): Promise<void> {
    if (this.running().some((name) => this.deps.gates[name].kind === 'game')) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const enough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, GAME_WAIT_MS)
      })
      await Promise.race([this.ask(), enough])
      clearTimeout(timer)
    }
    this.applyStops()
  }

  private answer(name: Name): Answer {
    this.settle()
    return this.answers!.get(name) ?? { on: false }
  }

  /** The gates that are on and that this page does not know to be stopped. */
  private running(): Name[] {
    return this.names.filter((name) => this.answers?.get(name)?.on)
  }

  private decide(): Map<Name, Answer> {
    const device = this.names.length && !this.deps.smoke() ? this.deps.device() : null
    if (device === null) {
      return new Map()
    }
    const file = this.file ?? parsed(this.deps.storage.getItem(SAVED_KEY))
    return new Map(this.names.map((name) => [name, this.decideOne(name, file, device)]))
  }

  private decideOne(name: Name, file: Switches | null, device: string): Answer {
    if (this.deps.allowed[name]?.() === false) {
      return { on: false }
    }
    const own = this.deps.storage.getItem(OWN_KEY + name)
    const chosen = own === 'on' || own === 'off'
    if (!file) {
      return { on: false, ...(!chosen && { field: 'late' }) }
    }
    const share = Object.hasOwn(file, name) ? file[name] : undefined
    if (!isShare(share)) {
      return { on: false }
    }
    if (chosen) {
      return { on: own === 'on' }
    }
    const on = gatePick(name, device) < share
    return { on, ...(share > 0 && share < 100 && { field: on ? 'on' : 'off' }) }
  }

  private ask(): Promise<void> {
    this.askedAt = this.deps.now()
    this.pending ??= this.deps
      .fetchSwitches()
      .then((text) => this.keep(parsed(text)))
      // The site did not answer: the last answer stands.
      .catch(() => undefined)
      .finally(() => {
        this.pending = null
      })
    return this.pending
  }

  /** A missing or broken file counts as an empty one, and the next visit starts without an answer. */
  private keep(file: Switches | null): void {
    this.file = file ?? {}
    const { storage } = this.deps
    // A refused write would live on in this page and keep it from taking a new release.
    if (!file || !storage.setItem(SAVED_KEY, JSON.stringify(file))) {
      storage.removeItem(SAVED_KEY)
    }
  }
}

export const featureGates = new FeatureGates<GateName>({
  gates: GATES,
  allowed: ALLOWED,
  fetchSwitches: async () => {
    // Long enough for a slow first visit to have the answer by the next one.
    const response = await fetch(SWITCHES_PATH, {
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
})
