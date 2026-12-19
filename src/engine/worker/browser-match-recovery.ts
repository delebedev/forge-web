import type { ClientToGREMessage, GREToClientMessage } from '@engine/generated/gre'
import { buildBoardProjection } from '@engine/state/gre-projection'
import { applyGsm, EMPTY_GAME_STATE, type GameState } from '@engine/state/gre-accumulator'
import { isRecord } from '@engine/state/gre-records'
import {
  ClientToMatchServiceMessageType,
  GameStateType,
  GREMessageType,
} from '@engine/generated/gre'
import { decodeMessage } from '@engine/wire/gre-proto'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import type { TranscriptBundle } from '@engine/replay/gre-transcript'
import type { BrowserEngine, BrowserMatch } from './browser-engine'
import type { GreFrameBatch } from '../runtime/gre-frame-source'
import type { GreStartConfig } from '../runtime/start'
import type { BrowserRecoveryReason } from '@shared/observability/analytics'

/** A recovery replay that cannot continue the saved match, with why. */
export class BrowserRecoveryError extends Error {
  readonly reason: BrowserRecoveryReason

  constructor(message: string, reason: BrowserRecoveryReason) {
    super(message)
    this.name = 'BrowserRecoveryError'
    this.reason = reason
  }
}

interface JournalInput {
  seq: number
  bytes: Uint8Array
  gre: ClientToGREMessage
}

/** The player's GRE messages in the journal, in order. */
async function journalInputs(journal: TranscriptBundle): Promise<JournalInput[]> {
  const greType = ClientToMatchServiceMessageType.ClientToGremessage
  const inputs: JournalInput[] = []
  for (const event of journal.events ?? []) {
    if (
      event.direction !== 'inbound' ||
      !isRecord(event.message) ||
      typeof event.message['payload'] !== 'string'
    ) {
      continue
    }
    const bytes = Uint8Array.from(atob(event.message['payload']), (c) => c.charCodeAt(0))
    const outer = await decodeMessage('ClientToMatchServiceMessage', bytes)
    if (outer['clientToMatchServiceMessageType'] !== greType) {
      continue
    }
    const gre = await decodeMessage('ClientToGREMessage', outer['payload'] as Uint8Array)
    inputs.push({ seq: event.seq, bytes, gre })
  }
  return inputs
}

const lastDecision = (inputs: JournalInput[]) =>
  [...inputs].reverse().find((input) => (input.gre.respId ?? 0) > 0)

/** Rebuild only through the request preceding the final submitted response. */
export async function replayBrowserMatch(
  engine: BrowserEngine,
  match: BrowserMatch,
  config: GreStartConfig,
  journal: TranscriptBundle,
  signal: AbortSignal,
) {
  if (journal.status?.truncated) {
    throw new BrowserRecoveryError('The saved match is incomplete.', 'journal-truncated')
  }
  if (!journal.context?.engineBuild || engine.releaseId !== journal.context.engineBuild) {
    throw new BrowserRecoveryError(
      'The saved match uses a different engine version.',
      'engine-changed',
    )
  }
  const inputs = await journalInputs(journal)
  // A match that failed before the player's first decision replays nothing: it is the same game
  // from its first request.
  const last = lastDecision(inputs)
  const lastSeq = last?.seq ?? -Infinity
  const expected = (journal.events ?? [])
    .filter((event) => event.direction === 'outbound' && event.seq < lastSeq)
    .flatMap((event) => journal.batches[event.batchIndex]?.messages ?? [])
    .filter(isGreMessage)
  // msgId alone identifies the request. Journals from older clients can carry a response state
  // id taken from an update that followed the request.
  const target = last
    ? [...expected].reverse().find((message) => message.msgId === last.gre.respId)
    : null
  if (last && !target) {
    throw new BrowserRecoveryError(
      'The saved decision request is missing.',
      'decision-request-missing',
    )
  }
  const connectType = GREMessageType.ConnectResp
  const collector = new BrowserReplayCollector(config)
  let hydrating = false
  const batches: GreFrameBatch[] = []
  let failure: Error | null = null
  match.source.start({
    onOpen() {},
    onReset() {},
    onClose: () => {
      failure = new BrowserRecoveryError('The replayed match closed.', 'replayed-match-closed')
    },
    onError: () => {
      // An engine that failed reports its own failure, not a replay error.
      failure =
        engine.failureCause() ??
        new BrowserRecoveryError('The replayed match failed.', 'replayed-match-failed')
    },
    onBatch: (batch) => {
      if (batch.authenticated) {
        return
      }
      if (!hydrating) {
        failure = new BrowserRecoveryError(
          'Replay delivered an intermediate update.',
          'intermediate-update',
        )
        return
      }
      batches.push(batch)
      collector.incoming(batch.messages)
    },
  })
  function assertHealthy() {
    if (failure) {
      throw failure
    }
  }
  const bootstrap = await buildBootstrapMessages(match.matchId, journal.viewerSeatId)
  const prefix = inputs.filter((input) => input.seq < lastSeq)
  signal.throwIfAborted()
  for (const bytes of [...bootstrap, ...prefix.map((input) => input.bytes)]) {
    signal.throwIfAborted()
    await engine.sendAndWait(match.source, bytes, true)
    assertHealthy()
  }
  signal.throwIfAborted()
  // Fresh handshake routing keeps the continuation journal replayable under its new match id.
  for (const bytes of bootstrap) {
    collector.outgoing(bytes)
  }
  const savedInputs = new Map(prefix.map((input) => [input.seq, input.bytes]))
  // Keep the known history for diagnostics; only the final resync hydrates the board.
  for (const event of journal.events ?? []) {
    if (event.seq >= lastSeq) {
      break
    }
    if (event.direction === 'outbound') {
      collector.incoming((journal.batches[event.batchIndex]?.messages ?? []).filter(isGreMessage))
    } else if (event.direction === 'inbound') {
      const bytes = savedInputs.get(event.seq)
      if (bytes) {
        collector.outgoing(bytes)
      }
    }
  }
  hydrating = true
  for (const bytes of bootstrap) {
    signal.throwIfAborted()
    collector.outgoing(bytes)
    await engine.sendAndWait(match.source, bytes)
  }
  await match.source.flush()
  assertHealthy()
  const resyncIndex = batches.findIndex((batch) =>
    batch.messages.some((message) => message.type === connectType),
  )
  const resync =
    resyncIndex < 0 ? [] : batches.slice(resyncIndex).flatMap((batch) => batch.messages)
  const full = resync.find((message) => message.gameStateMessage?.type === GameStateType.Full)
  const decision = (message: GREToClientMessage) =>
    Object.fromEntries(
      Object.entries(message).filter(([field]) => field !== 'gameStateId' && field !== 'msgId'),
    )
  // ponytail: the final decision verifies continuity; hidden state needs an engine checksum.
  const differs = (reason: BrowserRecoveryReason) =>
    new BrowserRecoveryError('The recovered decision differs from the saved match.', reason)
  if (!full) {
    throw differs('resync-differs')
  }
  if (!target) {
    return { collector, batches, request: null }
  }
  const request = resync.find((message) => message.type === target.type)
  if (!request || JSON.stringify(decision(request)) !== JSON.stringify(decision(target))) {
    throw differs('decision-differs')
  }
  const savedState = expected.reduce(
    (latest, message) => Math.max(latest, message.gameStateId ?? 0),
    0,
  )
  if (full.gameStateId !== request.gameStateId || request.gameStateId !== savedState + 1) {
    throw differs('resync-differs')
  }
  if (stateFingerprint(expected) !== stateFingerprint(batches.flatMap((batch) => batch.messages))) {
    throw differs('state-differs')
  }
  return { collector, batches, request }
}

/** Journal messages are stored decoded GRE messages; the journal itself is untyped JSON. */
function isGreMessage(value: unknown): value is GREToClientMessage {
  return isRecord(value)
}

/**
 * The board the messages leave, without any request's actions: the decision comparison covers the
 * pending request, and the saved stream still holds an earlier, answered actions request whenever
 * the pending decision is another kind of prompt.
 */
function stateFingerprint(messages: GREToClientMessage[]): string {
  const state = messages.reduce<GameState>(
    (state, message) =>
      message.gameStateMessage ? applyGsm(state, message.gameStateMessage) : state,
    EMPTY_GAME_STATE,
  )
  // Inspectable cards read hidden zones, where an incremental stream keeps what a full state omits.
  const { inspectableCards: _inspectable, ...board } = buildBoardProjection(state, new Map(), false)
  return JSON.stringify(
    {
      board,
      turn: state.turn,
      persistentAnnotations: state.persistentAnnotations,
      gameOver: state.gameOver,
      outcome: state.outcome,
    },
    (_field, value: unknown) =>
      value instanceof Map
        ? [...value.entries()].sort(([a], [b]) => Number(a) - Number(b))
        : isRecord(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value,
  )
}
