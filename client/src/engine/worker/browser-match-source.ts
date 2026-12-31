import { RemoteMatchSource } from '../runtime/remote-match-source'

export type BrowserEngineEvent = { event: string; data?: unknown; at: number }

export interface BrowserMatchHost {
  observeBatch?(messages: Record<string, unknown>[]): void
  send(source: BrowserMatchSource, bytes: Uint8Array): void
}

/** A generation-bound GRE source backed by the browser worker. */
export class BrowserMatchSource extends RemoteMatchSource {
  readonly matchId: string
  private readonly interruption = new AbortController()
  readonly interrupted = this.interruption.signal

  constructor(host: BrowserMatchHost, matchId: string, fixedLibraryPickDestinations = false) {
    super((bytes) => host.send(this, bytes), {
      observeBatch: (messages) => host.observeBatch?.(messages),
      fixedLibraryPickDestinations,
    })
    this.matchId = matchId
  }

  override receiveClose(): void {
    super.receiveClose()
    this.interruption.abort()
  }

  override receiveError(): void {
    super.receiveError()
    this.interruption.abort()
  }
}
