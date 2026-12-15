import { RemoteMatchSource } from '../runtime/remote-match-source'

export type BrowserEngineEvent = { event: string; data?: unknown; at: number }

export interface BrowserMatchHost {
  observeBatch?(messages: Record<string, unknown>[]): void
  send(source: BrowserMatchSource, bytes: Uint8Array): void
}

/** A generation-bound GRE source backed by the browser worker. */
export class BrowserMatchSource extends RemoteMatchSource {
  readonly matchId: string

  constructor(host: BrowserMatchHost, matchId: string) {
    super(
      (bytes) => host.send(this, bytes),
      (messages) => host.observeBatch?.(messages),
    )
    this.matchId = matchId
  }
}
