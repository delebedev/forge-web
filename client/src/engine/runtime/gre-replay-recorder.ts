import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import { BrowserReplayStreamer } from '@engine/replay/browser-replay-streamer'
import type { GREToClientMessage } from '@engine/generated/gre'
import type { CardMeta } from '@engine/state/gre-view-types'
import type { BrowserFailureSnapshot } from '@shared/observability/browser-failure-snapshot'
import type { GreStoreDependencies } from './gre-store'
import type { GreStoreObserver } from './gre-store-events'
import type { GreStartConfig } from './start'

/** Collects the match for replay and streams it to the server, as `GreStore` emits events. */
export class GreReplayRecorder implements Required<
  Pick<
    GreStoreObserver,
    | 'sourceAttached'
    | 'framesFolded'
    | 'framesSent'
    | 'inputArrived'
    | 'aiCut'
    | 'cardMetadata'
    | 'failureRetained'
    | 'sessionFinished'
    | 'sessionCleared'
  >
> {
  private collector: BrowserReplayCollector | null = null
  private streamer: BrowserReplayStreamer | null = null
  /** The last match's delivery, which a rebuild of that match takes over. */
  private delivery: { matchId: string; streamer: BrowserReplayStreamer | null } | null = null
  private readonly dependencies: GreStoreDependencies
  private readonly publish: () => void

  constructor(dependencies: GreStoreDependencies, publish: () => void) {
    this.dependencies = dependencies
    this.publish = publish
  }

  sourceAttached(
    config: GreStartConfig & { matchId: string },
    recovered?: BrowserReplayCollector,
  ): void {
    if (config.privateMatch && !config.people) {
      return
    }
    if (config.privateMatch && config.replayAttemptId && !recovered) {
      // This page starts with a fresh handshake, following the old host's acknowledged uploads.
      recovered = new BrowserReplayCollector(config)
      recovered.markResume()
    }
    // The match left delivering its last chunks; the rebuild continues its journal instead.
    if (recovered && this.delivery?.matchId === config.matchId) {
      this.delivery.streamer?.handOff()
    }
    this.collector = recovered ?? new BrowserReplayCollector(config)
    this.streamer = config.challengeId
      ? null
      : new BrowserReplayStreamer(
          this.collector,
          config.matchId,
          this.dependencies.replayUpload ?? fetch,
          () => this.publish(),
          undefined,
          this.dependencies.retiredReplays,
          config.privateMatch ? () => {} : this.dependencies.report,
        )
    this.delivery = { matchId: config.matchId, streamer: this.streamer }
  }

  framesFolded(messages: GREToClientMessage[]): void {
    this.collector?.incoming(messages)
    this.streamer?.observed()
  }

  framesSent(bytes: Uint8Array): void {
    this.collector?.outgoing(bytes)
    this.streamer?.observed()
  }

  /** A guest's bytes, given to the engine in this page. */
  guestSent(seat: number, bytes: Uint8Array): void {
    this.collector?.outgoing(bytes, seat)
    this.streamer?.observed()
  }

  inputArrived(bytes: Uint8Array, random: number | undefined): void {
    this.collector?.inputArrived(bytes, random)
  }

  aiCut(ordinal: number): void {
    this.collector?.aiCut(ordinal)
  }

  cardMetadata(cards: Iterable<CardMeta>): void {
    this.collector?.metadata(cards)
  }

  failureRetained(snapshot: BrowserFailureSnapshot): void {
    this.collector?.diagnostic(snapshot)
  }

  sessionFinished(reason: 'completed' | 'left' | 'interrupted'): void {
    this.streamer?.finish(reason === 'interrupted' ? 'left' : reason)
  }

  sessionCleared(): void {
    this.collector = null
    this.streamer = null
  }

  snapshot() {
    return this.collector?.snapshot('recovery') ?? null
  }

  diagnostics() {
    return this.streamer?.diagnostics()
  }

  flush(reason: string): Promise<boolean> {
    return this.streamer?.flush(reason) ?? Promise.resolve(false)
  }
}
