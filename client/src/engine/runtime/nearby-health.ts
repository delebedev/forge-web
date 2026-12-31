import { MAX_HEALTH_MS, NearbyHealthSchema, type NearbyHealthMessage } from '@contract/game-health'
import { analyticsTraffic, productionAudience } from '@shared/observability/analytics'
import { browserFields } from './game-health'

const KEY = 'forge-nearby-health'
const DAY = 86_400_000
const LIMIT = 16
type Outcome<T> = T extends NearbyHealthMessage
  ? Omit<T, keyof ReturnType<typeof browserFields> | 'elapsed_ms' | 'offline' | 'offline_shell'>
  : never

type Page = {
  localStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  navigator: Pick<Navigator, 'onLine'> & Partial<Pick<Navigator, 'locks'>>
  fetch(url: string, options: RequestInit): Promise<Response>
}
type Entry = { at: number; message: NearbyHealthMessage }

/** Only the outcomes in ADR 026. Validate again on read, before anything leaves storage. */
export class NearbyReports {
  private readonly page: Page

  constructor(page: Page) {
    this.page = page
  }

  private async queue(add: Entry[], take = false): Promise<Entry[]> {
    const update = () => {
      const storage = this.page.localStorage
      let raw: unknown
      try {
        raw = JSON.parse(storage.getItem(KEY) ?? '[]')
      } catch {
        raw = []
      }
      const valid: Entry[] = []
      const now = Date.now()
      for (const item of [...(Array.isArray(raw) ? raw.slice(-LIMIT) : []), ...add]) {
        if (Number.isSafeInteger(item?.at) && item.at <= now && now - item.at < DAY) {
          const { data } = NearbyHealthSchema.safeParse(item.message)
          if (data) {
            valid.push({ at: item.at, message: data })
          }
        }
      }
      if (take || !valid.length) {
        storage.removeItem(KEY)
      } else {
        valid.sort((a, b) => a.at - b.at)
        storage.setItem(KEY, JSON.stringify(valid.slice(-LIMIT)))
      }
      return take ? valid : []
    }
    // Tabs share a queue. Never hold its lock over the network.
    return this.page.navigator.locks ? this.page.navigator.locks.request(KEY, update) : update()
  }

  private async deliver(entries: Entry[]) {
    for (const [index, entry] of entries.entries()) {
      try {
        await this.page.fetch('/api/game-health', {
          method: 'POST',
          body: JSON.stringify(entry.message),
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          keepalive: true,
          signal: AbortSignal.timeout(5000),
        })
      } catch {
        // A local Wi-Fi connection can look online without a way to the server.
        await this.queue(entries.slice(index))
        return
      }
    }
  }

  async send(message: unknown) {
    const { data } = NearbyHealthSchema.safeParse(message)
    if (data) {
      const entry = { at: Date.now(), message: data }
      if (data.offline) {
        await this.queue([entry])
      } else {
        await this.deliver([entry])
      }
    }
  }

  async flush() {
    if (this.page.navigator.onLine !== false && this.page.localStorage.getItem(KEY)) {
      await this.deliver(await this.queue([], true))
    }
  }
}

async function deliverIfLive(run: (reports: NearbyReports) => Promise<void>) {
  if (
    productionAudience({
      production: import.meta.env?.PROD === true,
      hostname: window.location.hostname,
      smoke: analyticsTraffic(window) === 'smoke',
    })
  ) {
    await run(new NearbyReports(window))
  }
}

function later(run: (reports: NearbyReports) => Promise<void>) {
  if (typeof window !== 'undefined' && import.meta.env?.PROD) {
    // A blocked store or a lost page costs a report only.
    setTimeout(() => void deliverIfLive(run).catch(() => {}), 0)
  }
}

export function watchNearbyReports() {
  const flush = () => later((reports) => reports.flush())
  flush()
  window.addEventListener('online', flush)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      flush()
    }
  })
}

export function reportNearby(outcome: Outcome<NearbyHealthMessage>, started: number) {
  const elapsed_ms = Math.min(MAX_HEALTH_MS, Math.max(0, Date.now() - started))
  later((reports) =>
    reports.send({
      ...browserFields(),
      ...outcome,
      elapsed_ms,
      offline: navigator.onLine === false,
      offline_shell: document.documentElement.hasAttribute('data-nearby-shell'),
    }),
  )
}
