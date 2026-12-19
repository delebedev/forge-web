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

/** The player's GRE message in sent bytes; null for the handshake and other match messages. */
export async function greInput(bytes: Uint8Array): Promise<ClientToGREMessage | null> {
  const outer = await decodeMessage('ClientToMatchServiceMessage', bytes)
  if (
    outer['clientToMatchServiceMessageType'] !== ClientToMatchServiceMessageType.ClientToGremessage
  ) {
    return null
  }
  return decodeMessage('ClientToGREMessage', outer['payload'] as Uint8Array)
}

/** Every message the client sent, in order, as the journal keeps them. */
export function journalPayloads(journal: TranscriptBundle): Uint8Array[] {
  return (journal.events ?? []).flatMap((event) =>
    event.direction === 'inbound' &&
    isRecord(event.message) &&
    typeof event.message['payload'] === 'string'
      ? [Uint8Array.from(atob(event.message['payload']), (c) => c.charCodeAt(0))]
      : [],
  )
}

/** The player's GRE messages in the journal, in order. */
async function journalInputs(journal: TranscriptBundle): Promise<JournalInput[]> {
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
    const gre = await greInput(bytes)
    if (gre) {
      inputs.push({ seq: event.seq, bytes, gre })
    }
  }
  return inputs
}

const lastDecision = (inputs: JournalInput[]) =>
  [...inputs].reverse().find((input) => (input.gre.respId ?? 0) > 0)

/**
 * What a replay rebuilds and checks: the inputs replayed first, the request the player then
 * answered with the board it was given on, and the inputs sent after it once that board checks
 * out. A match that ended before the player's first answer has no target.
 */
export type ReplayPlan = {
  engineBuild: string | undefined
  viewerSeatId: number
  prefix: Uint8Array[]
  target: { request: GREToClientMessage; stateId: number; fingerprint: string } | null
  tail: Uint8Array[]
}

/** Recover game rebuilds through the request the player last answered: that answer is undone. */
export async function journalPlan(journal: TranscriptBundle): Promise<ReplayPlan> {
  if (journal.status?.truncated) {
    throw new BrowserRecoveryError('The saved match is incomplete.', 'journal-truncated')
  }
  const inputs = await journalInputs(journal)
  const last = lastDecision(inputs)
  const lastSeq = last?.seq ?? -Infinity
  const expected = (journal.events ?? [])
    .filter((event) => event.direction === 'outbound' && event.seq < lastSeq)
    .flatMap((event) => journal.batches[event.batchIndex]?.messages ?? [])
    .filter(isGreMessage)
  // msgId alone identifies the request. Journals from older clients can carry a response state
  // id taken from an update that followed the request.
  const request = last
    ? [...expected].reverse().find((message) => message.msgId === last.gre.respId)
    : null
  if (last && !request) {
    throw new BrowserRecoveryError(
      'The saved decision request is missing.',
      'decision-request-missing',
    )
  }
  return {
    engineBuild: journal.context?.engineBuild,
    viewerSeatId: journal.viewerSeatId,
    prefix: inputs.filter((input) => input.seq < lastSeq).map((input) => input.bytes),
    target: request
      ? {
          request,
          stateId: expected.reduce(
            (latest, message) => Math.max(latest, message.gameStateId ?? 0),
            0,
          ),
          fingerprint: stateFingerprint(expected),
        }
      : null,
    tail: [],
  }
}

/**
 * Rebuild through the plan's target, check it, send the tail, and hand back the board for the
 * store. `history` is every GRE message the replay delivered before the resync, so the client can
 * rebuild what it sums over a game (commander damage, the game log); `batches` are the resync and
 * the tail's frames; `request` is the target request when there is no tail to answer it.
 */
export async function replayBrowserMatch(
  engine: BrowserEngine,
  match: BrowserMatch,
  config: GreStartConfig,
  plan: ReplayPlan,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void = () => {},
) {
  if (!plan.engineBuild || engine.releaseId !== plan.engineBuild) {
    throw new BrowserRecoveryError(
      'The saved match uses a different engine version.',
      'engine-changed',
    )
  }
  const target = plan.target
  const connectType = GREMessageType.ConnectResp
  const collector = new BrowserReplayCollector(config)
  let hydrating = false
  const history: GREToClientMessage[] = []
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
      collector.incoming(batch.messages)
      if (hydrating) {
        batches.push(batch)
      } else {
        history.push(...batch.messages)
      }
    },
  })
  function assertHealthy() {
    if (failure) {
      throw failure
    }
  }
  const send = async (bytes: Uint8Array) => {
    signal.throwIfAborted()
    collector.outgoing(bytes)
    await engine.sendAndWait(match.source, bytes)
    assertHealthy()
  }
  const bootstrap = await buildBootstrapMessages(match.matchId, plan.viewerSeatId)
  const total = bootstrap.length + plan.prefix.length + plan.tail.length
  let done = 0
  const replay = async (inputs: Uint8Array[]) => {
    for (const bytes of inputs) {
      await send(bytes)
      onProgress(++done, total)
    }
    await match.source.flush()
    assertHealthy()
  }
  const decision = (message: GREToClientMessage) =>
    Object.fromEntries(
      Object.entries(message).filter(([field]) => field !== 'gameStateId' && field !== 'msgId'),
    )
  // ponytail: the final decision verifies continuity; hidden state needs an engine checksum.
  const differs = (reason: BrowserRecoveryReason) =>
    new BrowserRecoveryError('The recovered decision differs from the saved match.', reason)
  await replay([...bootstrap, ...plan.prefix])
  // The replayed match must stand where the saved one did when the player answered: the same
  // request, state id and board. The answer and later inputs follow before any resync, so they
  // answer the requests they were given.
  if (target) {
    const request = [...history].reverse().find((message) => message.type === target.request.type)
    if (
      !request ||
      JSON.stringify(decision(request)) !== JSON.stringify(decision(target.request))
    ) {
      throw differs('decision-differs')
    }
    const stateId = history.reduce(
      (latest, message) => Math.max(latest, message.gameStateId ?? 0),
      0,
    )
    if (stateId !== target.stateId) {
      throw differs('resync-differs')
    }
    if (target.fingerprint !== stateFingerprint(history)) {
      throw differs('state-differs')
    }
  }
  await replay(plan.tail)
  // A second handshake makes the engine send the whole board again: the resync.
  hydrating = true
  for (const bytes of bootstrap) {
    await send(bytes)
  }
  await match.source.flush()
  assertHealthy()
  const resyncIndex = batches.findIndex((batch) =>
    batch.messages.some((message) => message.type === connectType),
  )
  const resync =
    resyncIndex < 0 ? [] : batches.slice(resyncIndex).flatMap((batch) => batch.messages)
  const full = resync.find((message) => message.gameStateMessage?.type === GameStateType.Full)
  const lastStateId = history.reduce(
    (latest, message) => Math.max(latest, message.gameStateId ?? 0),
    0,
  )
  if (!full || full.gameStateId !== lastStateId + 1) {
    throw differs('resync-differs')
  }
  // The request open after the replay, as the resync sent it again.
  const request =
    target && plan.tail.length === 0
      ? (resync.find((message) => message.type === target.request.type) ?? null)
      : null
  return { collector, history, batches, request }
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
  return fingerprintState(
    messages.reduce<GameState>(
      (state, message) =>
        message.gameStateMessage ? applyGsm(state, message.gameStateMessage) : state,
      EMPTY_GAME_STATE,
    ),
  )
}

/** The board a game state shows, as `stateFingerprint` compares it. */
export function fingerprintState(state: GameState): string {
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
