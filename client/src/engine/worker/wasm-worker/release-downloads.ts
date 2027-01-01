import type { BrowserReleaseAsset } from '../browser-release'
import { ENGINE_RUNTIME } from '../browser-runtime'
import { assetMatches } from '../release-asset'

export const ASSET_SLOW_MS = 15_000
// Leave time for the worker's answer to reach the host before its idle deadline.
export const ASSET_DEAD_MS = ENGINE_RUNTIME.initializationTimeoutMs - 10_000
const RETRY_DELAYS_MS = [1_000, 4_000]
const RETRYABLE_STATUSES = [408, 425, 429, 500, 502, 503, 504]

type Silence = 'first-byte' | 'body'
type Wait = 'waiting' | 'resumed' | 'no-data' | 'interrupted'

export class ReleaseDownloadFailure extends Error {
  readonly kind: 'fetch' | 'stall' | 'http' | 'integrity' | 'decode'
  readonly status?: number
  readonly received?: number

  constructor(
    message: string,
    kind: ReleaseDownloadFailure['kind'],
    status?: number,
    received?: number,
  ) {
    super(message)
    this.kind = kind
    this.status = status
    this.received = received
  }
}

type Watch = {
  bytes?: (loaded: number) => void
  wait: (state: Wait) => void
}

type Download = {
  promise: Promise<Uint8Array<ArrayBuffer>>
  loaded: number
  waiting: boolean
  networkRetries: number
  renewDeadline?: () => void
  watch?: Watch
}

/** A start takes both pending and completed preload bodies. The browser may not cache large files. */
export class ReleaseDownloads {
  private readonly inFlight = new Map<string, Download>()
  private readonly preloaded = new Map<string, Uint8Array<ArrayBuffer>>()
  private retainPreloads = true
  private readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  private readonly chunk: (bytes: number) => void
  private readonly retry: (path: string, attempt: number, failure: ReleaseDownloadFailure) => void

  constructor(
    fetch: ReleaseDownloads['fetch'],
    chunk: ReleaseDownloads['chunk'],
    retry: ReleaseDownloads['retry'],
  ) {
    this.fetch = fetch
    this.chunk = chunk
    this.retry = retry
  }

  read(asset: BrowserReleaseAsset, watch?: Watch): Promise<Uint8Array<ArrayBuffer>> {
    const preloaded = this.preloaded.get(asset.url)
    if (preloaded) {
      if (watch) {
        this.preloaded.delete(asset.url)
        watch.bytes?.(preloaded.byteLength)
      }
      return Promise.resolve(preloaded)
    }
    let download = this.inFlight.get(asset.url)
    if (!download) {
      download = { loaded: 0, waiting: false, networkRetries: 0, promise: this.download(asset) }
      this.inFlight.set(asset.url, download)
    }
    if (watch) {
      if (!download.watch) {
        // A speculative request is still useful, but it cannot spend the player's start budget.
        download.networkRetries = 0
        download.renewDeadline?.()
      }
      download.watch = watch
      if (download.loaded) {
        watch.bytes?.(download.loaded)
      }
      if (download.waiting) {
        watch.wait('waiting')
      }
    }
    return download.promise
  }

  hasPreloaded(url: string) {
    return this.preloaded.has(url)
  }

  finishPreload() {
    this.retainPreloads = false
    this.preloaded.clear()
  }

  private async download(asset: BrowserReleaseAsset) {
    // Register the request before a fetch can produce a progress callback.
    await Promise.resolve()
    const download = this.inFlight.get(asset.url)!
    let cache: RequestCache = 'default'
    let retries = 0
    try {
      for (;;) {
        try {
          const bytes = await verified(asset, await this.receive(asset, download, cache))
          if (this.retainPreloads && !download.watch) {
            this.preloaded.set(asset.url, bytes)
          }
          return bytes
        } catch (error) {
          if (!(error instanceof ReleaseDownloadFailure) || error.kind === 'stall') {
            throw error
          }
          const integrity = error.kind === 'integrity' || error.kind === 'decode'
          if (integrity ? cache === 'reload' : download.networkRetries >= RETRY_DELAYS_MS.length) {
            throw error
          }
          if (error.kind === 'http' && !RETRYABLE_STATUSES.includes(error.status!)) {
            throw error
          }
          if (download.watch) {
            this.retry(asset.path, ++retries, error)
          }
          if (integrity) {
            // A reload bypasses the HTTP cache and replaces its entry on success.
            cache = 'reload'
          } else {
            const delay = RETRY_DELAYS_MS[download.networkRetries++]
            await new Promise((resolve) => setTimeout(resolve, delay))
          }
        }
      }
    } finally {
      this.inFlight.delete(asset.url)
    }
  }

  private async receive(
    asset: BrowserReleaseAsset,
    download: Download,
    cache: RequestCache,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const abort = new AbortController()
    const chunks: Uint8Array[] = []
    let slow: ReturnType<typeof setTimeout> | undefined
    let deadline: ReturnType<typeof setTimeout> | undefined
    let silence: Silence | undefined
    download.loaded = 0
    const renewDeadline = () => {
      clearTimeout(deadline)
      deadline = setTimeout(() => {
        silence = download.loaded ? 'body' : 'first-byte'
        abort.abort()
      }, ASSET_DEAD_MS)
    }
    download.renewDeadline = renewDeadline
    const wait = () => {
      clearTimeout(slow)
      slow = setTimeout(() => {
        download.waiting = true
        download.watch?.wait('waiting')
      }, ASSET_SLOW_MS)
      renewDeadline()
    }
    const resumed = () => {
      if (download.waiting) {
        download.waiting = false
        download.watch?.wait('resumed')
      }
    }
    try {
      wait()
      const response = await this.fetch(asset.url, { signal: abort.signal, cache })
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        throw new ReleaseDownloadFailure(
          `Asset download failed: ${asset.path} (${response.status})`,
          'http',
          response.status,
        )
      }
      const reader = response.body?.getReader()
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) {
            break
          }
          if (value.byteLength) {
            resumed()
            wait()
            chunks.push(value)
            download.loaded += value.byteLength
            this.chunk(value.byteLength)
            download.watch?.bytes?.(download.loaded)
          }
        }
      }
      const bytes = new Uint8Array(download.loaded)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      return bytes
    } catch (error) {
      if (silence) {
        download.waiting = false
        download.watch?.wait(silence === 'first-byte' ? 'no-data' : 'interrupted')
        throw new ReleaseDownloadFailure(
          `Release asset stopped responding: ${asset.path}`,
          'stall',
          undefined,
          download.loaded,
        )
      }
      throw error instanceof ReleaseDownloadFailure
        ? error
        : new ReleaseDownloadFailure(`Asset download failed: ${asset.path}`, 'fetch')
    } finally {
      clearTimeout(slow)
      clearTimeout(deadline)
      delete download.renewDeadline
      resumed()
    }
  }
}

async function verified(asset: BrowserReleaseAsset, bytes: Uint8Array<ArrayBuffer>) {
  try {
    if (await assetMatches(asset, bytes)) {
      return bytes
    }
  } catch (error) {
    throw new ReleaseDownloadFailure(String(error), 'decode', undefined, bytes.byteLength)
  }
  throw new ReleaseDownloadFailure(
    `Release asset mismatch: ${asset.path}`,
    'integrity',
    undefined,
    bytes.byteLength,
  )
}
