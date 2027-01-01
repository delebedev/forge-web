import { getBrowserRelease } from './browser-release'
import { ENGINE_RUNTIME, selectEngineRuntime } from './browser-runtime'
import type { BrowserEngineEvent } from './browser-match-source'

type Warmup = {
  status: 'none' | 'partial' | 'complete' | 'failed'
  bytes: number
  durationMs: number
}
type Preload = {
  worker: Worker
  releaseId: string
  online?: BrowserEngineEvent
  attachSetup: (signal: AbortSignal) => void
  detachSetup: () => void
}

let preload: Preload | undefined
let warmup: Warmup = { status: 'none', bytes: 0, durationMs: 0 }
// Give navigation and the saved-game check time to hand the worker to the next screen.
const HANDOFF_MS = 10_000

export const createBrowserWorker = (url: string) => new Worker(url)

export function browserWarmupState(): Warmup {
  return warmup
}

export async function warmBrowserRelease(signal: AbortSignal): Promise<void> {
  if (!preload && warmup.status === 'complete') {
    return
  }
  const release = await getBrowserRelease()
  if (signal.aborted) {
    return
  }
  if (preload) {
    preload.attachSetup(signal)
    return
  }
  const path = selectEngineRuntime(release)?.entry.worker
  const asset = release.assets.find((entry) => entry.path === path)
  if (!asset) {
    return
  }
  const started = performance.now()
  const worker = createBrowserWorker(asset.url)
  let limit: ReturnType<typeof setTimeout> | undefined
  let setup: AbortSignal | undefined
  const leaveSetup = () => {
    clearTimeout(limit)
    limit = setTimeout(retire, HANDOFF_MS)
  }
  const detachSetup = () => {
    clearTimeout(limit)
    setup?.removeEventListener('abort', leaveSetup)
  }
  const attachSetup = (next: AbortSignal) => {
    detachSetup()
    setup = next
    setup.addEventListener('abort', leaveSetup, { once: true })
    if (!candidate.online) {
      limit = setTimeout(failed, ENGINE_RUNTIME.initializationTimeoutMs)
    }
  }
  const candidate: Preload = {
    worker,
    releaseId: release.releaseId,
    attachSetup,
    detachSetup,
  }
  const detach = () => {
    worker.removeEventListener('message', receive)
    worker.removeEventListener('error', failed)
  }
  const retire = () => {
    detachSetup()
    detach()
    if (preload === candidate) {
      worker.terminate()
      preload = undefined
    }
  }
  const failed = () => {
    warmup = { status: 'failed', bytes: 0, durationMs: Math.round(performance.now() - started) }
    retire()
  }
  const receive = ({ data }: MessageEvent<BrowserEngineEvent>) => {
    if (data.event === 'worker-online') {
      candidate.online = data
      if (!setup?.aborted) {
        clearTimeout(limit)
      }
    } else if (data.event === 'preload-result') {
      const { status, bytes } = data.data as Pick<Warmup, 'status' | 'bytes'>
      warmup = { status, bytes, durationMs: Math.round(performance.now() - started) }
      detach()
    }
  }
  preload = candidate
  worker.addEventListener('message', receive)
  worker.addEventListener('error', failed)
  attachSetup(signal)
  worker.postMessage({ type: 'preload', release })
}

/** Called only for the browser's real worker, never for a test worker or a different release. */
export function takePreloadedWorker(releaseId: string): Preload | undefined {
  const candidate = preload
  if (candidate?.releaseId !== releaseId) {
    return undefined
  }
  preload = undefined
  candidate.detachSetup()
  return candidate
}
