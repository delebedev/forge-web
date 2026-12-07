/**
 * Samples the engine worker's JavaScript heap through the Chrome DevTools Protocol. Only Chromium
 * exposes a worker's heap; elsewhere `start` returns null and the benchmark reports no heap.
 *
 * Dedicated workers are child targets of the page. Playwright keeps its own flattened session, so
 * this probe opens a second page session and talks to the worker through the non-flattened
 * `Target.sendMessageToTarget` channel, which leaves Playwright's session untouched.
 */
import type { CDPSession, Page } from '@playwright/test'

type HeapUsage = { usedSize: number; totalSize: number }

export class WorkerHeapProbe {
  private worker: string | null = null
  private next = 1
  private readonly pending = new Map<number, (message: Record<string, unknown>) => void>()
  private timer: ReturnType<typeof setInterval> | null = null
  peakBytes = 0

  private readonly cdp: CDPSession

  private constructor(cdp: CDPSession, workerUrl: RegExp) {
    this.cdp = cdp
    cdp.on('Target.attachedToTarget', (event) => {
      if (event.targetInfo.type === 'worker' && workerUrl.test(event.targetInfo.url)) {
        this.worker = event.sessionId
        this.peakBytes = 0
      }
    })
    cdp.on('Target.detachedFromTarget', (event) => {
      if (event.sessionId === this.worker) {
        this.worker = null
      }
    })
    cdp.on('Target.receivedMessageFromTarget', (event) => {
      const message = JSON.parse(event.message) as Record<string, unknown>
      this.pending.get(Number(message['id']))?.(message)
    })
  }

  /** Attaches before the worker starts, so the engine worker is caught as it is created. */
  static async start(page: Page, workerUrl: RegExp, sampleMs = 1_000) {
    if (page.context().browser()?.browserType().name() !== 'chromium') {
      return null
    }
    const cdp = await page.context().newCDPSession(page)
    const probe = new WorkerHeapProbe(cdp, workerUrl)
    await cdp.send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: false,
    })
    probe.timer = setInterval(() => void probe.sample(), sampleMs)
    return probe
  }

  get attached(): boolean {
    return this.worker != null
  }

  async sample(): Promise<number | null> {
    const usage = (await this.call('Runtime.getHeapUsage')) as HeapUsage | null
    if (usage) {
      this.peakBytes = Math.max(this.peakBytes, usage.usedSize)
    }
    return usage?.usedSize ?? null
  }

  /** Forces a full collection in the worker, then reads its heap. */
  async afterGc(): Promise<number | null> {
    await this.call('HeapProfiler.collectGarbage')
    return this.sample()
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer)
    }
    await this.cdp.detach().catch(() => undefined)
  }

  private call(method: string, timeoutMs = 10_000): Promise<unknown> {
    const sessionId = this.worker
    if (!sessionId) {
      return Promise.resolve(null)
    }
    const id = this.next++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve(null)
      }, timeoutMs)
      this.pending.set(id, (message) => {
        clearTimeout(timer)
        this.pending.delete(id)
        resolve(message['result'] ?? null)
      })
      this.cdp
        .send('Target.sendMessageToTarget', {
          sessionId,
          message: JSON.stringify({ id, method, params: {} }),
        })
        .catch(() => resolve(null))
    })
  }
}
