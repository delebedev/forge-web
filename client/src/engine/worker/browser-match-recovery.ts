import type { ClientToGREMessage, GREToClientMessage } from '@engine/generated/gre'
import { buildBoardProjection } from '@engine/state/gre-projection'
import { applyGsm, EMPTY_GAME_STATE, type GameState } from '@engine/state/gre-accumulator'
import { isRecord } from '@engine/state/gre-records'
import {
  ClientToMatchServiceMessageType,
  GameStage,
  GameStateType,
  GREMessageType,
} from '@engine/generated/gre'
import { decodeMessage } from '@engine/wire/gre-proto'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import {
  ANSWERED_REQUEST_TYPES,
  DECISION_REQUEST_TYPES,
  isReplayDecision,
  isReplayEnd,
} from '@engine/wire/gre-decisions'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import { untilAborted } from '@engine/runtime/saved-match-idb'
import type { TranscriptBundle } from '@engine/replay/gre-transcript'
import type { BrowserEngine, BrowserMatch } from './browser-engine'
import type { EngineCopy } from './engine-tape'
import { FrameChain, type FrameCheck } from './frame-chain'
import type { GreFrameBatch } from '../runtime/gre-frame-source'
import type { GreStartConfig } from '../runtime/start'
import type { SavedCheckpoint } from '../runtime/saved-match'
import type {
  BrowserRecoveryReason,
  RecoveryDecision,
  RecoveryStateSequence,
} from '@shared/observability/analytics'

/** Time to start recovery, then time without a completed replay move. */
export const BROWSER_RECOVERY_TIMEOUT_MS = 240_000

/** A recovery replay that cannot continue the saved match, with why. */
export class BrowserRecoveryError extends Error {
  readonly reason: BrowserRecoveryReason
  readonly sequence?: RecoveryStateSequence
  readonly decision?: RecoveryDecision

  constructor(
    message: string,
    reason: BrowserRecoveryReason,
    sequence?: RecoveryStateSequence,
    decision?: RecoveryDecision,
  ) {
    super(message)
    this.name = 'BrowserRecoveryError'
    this.reason = reason
    this.sequence = sequence
    this.decision = decision
  }
}

/**
 * Where the match's client handshook again (a resume, or a Recover, made the engine send the whole
 * board again, renumbered): a replay handshakes there too, so later ids line up.
 */
export const RESYNC = 'resync'
export type ReplayInput = Uint8Array | typeof RESYNC

type SentInput = { input: ReplayInput; gre: ClientToGREMessage | null }

/** The player's GRE message in sent bytes; null for the handshake and other match messages. */
export async function greInput(bytes: Uint8Array): Promise<ClientToGREMessage | null> {
  const input = await sentInput(bytes)
  return input === RESYNC ? null : input
}

/** A GRE message, the start of a handshake, or null for the rest of a handshake. */
async function sentInput(bytes: Uint8Array): Promise<ClientToGREMessage | typeof RESYNC | null> {
  const outer = await decodeMessage('ClientToMatchServiceMessage', bytes)
  const type = outer['clientToMatchServiceMessageType']
  if (type === ClientToMatchServiceMessageType.AuthenticateRequest) {
    return RESYNC
  }
  if (type !== ClientToMatchServiceMessageType.ClientToGremessage) {
    return null
  }
  return decodeMessage('ClientToGREMessage', outer['payload'] as Uint8Array)
}

/**
 * What a replay sends for each message the client sent, in order: its GRE messages, a resync for
 * each handshake after the first (the replay makes its own first), null for the rest.
 */
export async function replayInputs(
  sent: Uint8Array[],
  signal?: AbortSignal,
): Promise<(SentInput | null)[]> {
  const inputs: (SentInput | null)[] = []
  let handshakes = 0
  for (const bytes of sent) {
    signal?.throwIfAborted()
    const input = await sentInput(bytes)
    if (input === RESYNC) {
      inputs.push(handshakes++ > 0 ? { input, gre: null } : null)
    } else {
      inputs.push(input ? { input: bytes, gre: input } : null)
    }
  }
  return inputs
}

/** The replay inputs of `inputs[from, to)`. */
export const replaySlice = (inputs: (SentInput | null)[], from: number, to?: number) =>
  inputs.slice(from, to).flatMap((sent) => (sent ? [sent.input] : []))

export const sentEvents = (journal: TranscriptBundle) =>
  (journal.events ?? []).flatMap((event) =>
    event.direction === 'inbound' &&
    isRecord(event.message) &&
    typeof event.message['payload'] === 'string'
      ? [
          {
            seq: event.seq,
            event,
            bytes: Uint8Array.from(atob(event.message['payload']), (c) => c.charCodeAt(0)),
          },
        ]
      : [],
  )

/** Every message the client sent, in order, as the journal keeps them. */
export function journalPayloads(journal: TranscriptBundle): Uint8Array[] {
  return sentEvents(journal).map((event) => event.bytes)
}

/**
 * What a replay rebuilds and checks: the inputs replayed first, the request the player then
 * answered with the board it was given on, and the inputs sent after it once that board checks
 * out. A match that ended before the player's first answer has no target.
 */
export type ReplayPlan = {
  /**
   * An engine that already stands after the inputs before `prefix`; what it sent and was sent until
   * then comes from its tape. `answerAt` counts the inputs before the target's answer when the tape
   * holds that answer.
   */
  copy?: { engine: EngineCopy; answerAt: number | null }
  verifyReopened?: boolean
  engineBuild: string | undefined
  /** Set only by an admitted saved-solo trial for this exact destination. */
  crossBuildTo?: string
  /**
   * Where the AI's time limit cut the recorded match off; the replay cuts the same decisions
   * whatever the device's speed. Null for a journal without them: the replay then runs on the
   * clock, and the checks below end it if a decision came out differently.
   */
  aiCuts: number[] | null
  viewerSeatId: number
  prefix: ReplayInput[]
  target: {
    request: GREToClientMessage
    stateId: number
    fingerprint: string
    /** Set by a save: on its own engine this replaces every comparison the page makes itself. */
    check?: FrameCheck
    /**
     * Where the engine's random stream stood when the answer arrived, null when unknown: a stream
     * that moved elsewhere is another game, also while the board still looks the same.
     */
    random: number | null
  } | null
  tail: ReplayInput[]
}

/**
 * The AI cuts made before the input at `seq`: the replay stops there, and the cuts after it belong
 * to the play it undoes. Null when they are unknown, also when `seq` lies inside a replay this
 * match was rebuilt by: the cuts it carried over are not placed among its inputs.
 */
export function cutsBefore(journal: TranscriptBundle, seq: number): number[] | null {
  const { aiCuts, aiCutsAt, aiCutsReplayed = 0 } = journal.context ?? {}
  if (!aiCuts || aiCutsAt?.length !== aiCuts.length) {
    return null
  }
  if (aiCutsReplayed > 0 && aiCutsAt[0]! >= seq) {
    return null
  }
  return aiCuts.filter((_cut, index) => aiCutsAt[index]! < seq)
}

/** Recover game rebuilds through the request the player last answered: that answer is undone. */
export async function journalPlan(
  journal: TranscriptBundle,
  answerSeq?: number,
): Promise<ReplayPlan> {
  if (journal.status?.truncated) {
    throw new BrowserRecoveryError('The saved match is incomplete.', 'journal-truncated')
  }
  const events = sentEvents(journal).filter((event) => answerSeq == null || event.seq <= answerSeq)
  const inputs = await replayInputs(events.map((event) => event.bytes))
  let lastIndex = inputs.length - 1
  while (lastIndex >= 0 && !((inputs[lastIndex]?.gre?.respId ?? 0) > 0)) {
    lastIndex--
  }
  const last = lastIndex < 0 ? null : inputs[lastIndex]!.gre!
  const lastSeq = lastIndex < 0 ? -Infinity : events[lastIndex]!.seq
  if (answerSeq != null && lastSeq !== answerSeq) {
    throw new BrowserRecoveryError('Missing answer', 'decision-request-missing')
  }
  const answered = (journal.events ?? [])
    .filter((event) => event.direction === 'outbound' && event.seq < lastSeq)
    .map((event) => journal.batches[event.batchIndex])
  const expected = answered.flatMap((batch) => batch?.messages ?? []).filter(isGreMessage)
  // msgId alone identifies the request. Journals from older clients can carry a response state
  // id taken from an update that followed the request.
  const request = last
    ? [...expected].reverse().find((message) => message.msgId === last.respId)
    : null
  if (last && !request) {
    throw new BrowserRecoveryError(
      'The saved decision request is missing.',
      'decision-request-missing',
    )
  }
  return {
    verifyReopened: answerSeq != null,
    engineBuild: journal.context?.engineBuild,
    // Before the first answer, every cut led up to the request the replay stops at.
    aiCuts: cutsBefore(journal, last ? lastSeq : Infinity),
    viewerSeatId: journal.viewerSeatId,
    prefix: replaySlice(inputs, 0, Math.max(lastIndex, 0)),
    target: request
      ? {
          request,
          stateId: expected.reduce(
            (latest, message) => Math.max(latest, message.gameStateId ?? 0),
            0,
          ),
          fingerprint: stateFingerprint(expected),
          random: journal.events?.find((event) => event.seq === lastSeq)?.random ?? null,
        }
      : null,
    tail: [],
  }
}

/** The opening handshake counts as one move, as does each later resync. */
export const replayMoveCount = (plan: ReplayPlan) => 1 + plan.prefix.length + plan.tail.length

/**
 * Rebuild through the plan's target, check it, send the tail, and hand back the board for the
 * store. `history` is every GRE message the replay delivered before the resync, so the client can
 * rebuild what it sums over a game (commander damage, the game log); `batches` are the resync and
 * the tail's frames; `frames` counts every frame of both; `request` is the target request when there
 * is no tail to answer it.
 */
export async function replayBrowserMatch(
  engine: BrowserEngine,
  match: BrowserMatch,
  config: GreStartConfig,
  plan: ReplayPlan,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void = () => {},
) {
  const crossBuild = plan.crossBuildTo != null && plan.crossBuildTo !== plan.engineBuild
  if (!plan.engineBuild || engine.releaseId !== (plan.crossBuildTo ?? plan.engineBuild)) {
    throw new BrowserRecoveryError(
      'The saved match uses a different engine version.',
      'engine-changed',
    )
  }
  const target = plan.target
  const connectType = GREMessageType.ConnectResp
  const differs = (
    reason: BrowserRecoveryReason,
    sequence?: RecoveryStateSequence,
    decision?: RecoveryDecision,
  ) =>
    new BrowserRecoveryError(
      'The recovered decision differs from the saved match.',
      reason,
      sequence,
      decision,
    )
  /** The replay stands at a request of another type, or at the saved type with other content. */
  const requestDiffers = (type: number | undefined, replayed: GREToClientMessage[]) =>
    differs('decision-differs', undefined, {
      found: latestDecision(replayed, ANSWERED_REQUEST_TYPES)?.type === type ? 'changed' : 'absent',
      request: Object.entries(GREMessageType).find(([, value]) => value === type)?.[0] ?? 'unknown',
    })
  if (crossBuild) {
    if (!target) {
      throw differs('cross-build-checkpoint-missing')
    }
    if (target.random == null) {
      throw differs('cross-build-rng-missing')
    }
    if (!plan.aiCuts) {
      throw differs('cross-build-ai-cuts-missing')
    }
    if (plan.aiCuts.length !== 0) {
      throw differs('cross-build-ai-cut-recorded')
    }
    if (plan.tail.length !== 1) {
      throw differs('cross-build-tail-unverified')
    }
  }
  const collector = new BrowserReplayCollector(
    crossBuild ? { ...config, engineBuild: engine.releaseId } : config,
  )
  let hydrating = false
  let sentCount = 0
  const sentBytes: Uint8Array[] = []
  const history: GREToClientMessage[] = []
  const batches: GreFrameBatch[] = []
  const frames = new FrameChain()
  let failure: Error | null = null
  let wake: (() => void) | undefined
  let latestReplyTo = 0
  let finished = false
  match.source.start({
    onOpen() {},
    onReset() {},
    onClose: () => {
      failure = new BrowserRecoveryError('The replayed match closed.', 'replayed-match-closed')
      wake?.()
    },
    onError: () => {
      // An engine that failed reports its own failure, not a replay error.
      failure =
        engine.failureCause() ??
        new BrowserRecoveryError('The replayed match failed.', 'replayed-match-failed')
      wake?.()
    },
    onBatch: (batch) => {
      if (batch.authenticated) {
        return
      }
      if (
        crossBuild &&
        batch.messages.some((message) => message.type === GREMessageType.IllegalRequest)
      ) {
        failure = differs('decision-differs')
      }
      collector.incoming(batch.messages)
      frames.add(batch)
      if (hydrating) {
        batches.push(batch)
      } else {
        history.push(...batch.messages)
        for (const message of batch.messages) {
          if (isReplayDecision(message)) {
            latestReplyTo = Math.max(latestReplyTo, message.msgId ?? 0)
          }
          finished ||= isReplayEnd(message)
        }
      }
      wake?.()
    },
  })
  function assertHealthy() {
    signal.throwIfAborted()
    if (failure) {
      throw failure
    }
  }
  const send = async (bytes: Uint8Array) => {
    signal.throwIfAborted()
    sentCount++
    sentBytes.push(bytes)
    collector.outgoing(bytes)
    const random = await engine.sendAndWait(match.source, bytes)
    collector.inputArrived(bytes, random)
    assertHealthy()
    return random
  }
  const bootstrap = await buildBootstrapMessages(match.matchId, plan.viewerSeatId)
  const total = replayMoveCount(plan)
  let done = 0
  const latestDecision = (messages: GREToClientMessage[], types = DECISION_REQUEST_TYPES) => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const { type, msgId, actionsAvailableReq } = messages[i]!
      if (
        msgId &&
        types.has(type ?? 0) &&
        (type !== GREMessageType.ActionsAvailableReq || actionsAvailableReq?.actions?.length)
      ) {
        return messages[i]
      }
    }
    return undefined
  }
  const replay = async (inputs: ReplayInput[], answerRandom?: number) => {
    for (const input of inputs) {
      if (crossBuild && input !== RESYNC) {
        const answer = await greInput(input)
        if (answer?.respId) {
          await match.source.flush()
          if (latestDecision(history)?.msgId !== answer.respId) {
            throw differs('decision-differs')
          }
        }
      }
      for (const bytes of input === RESYNC ? bootstrap : [input]) {
        const random = await send(bytes)
        if (answerRandom != null && random !== answerRandom) {
          throw differs('random-differs')
        }
      }
      onProgress(++done, total)
    }
    await match.source.flush()
    assertHealthy()
  }
  const decision = (message: GREToClientMessage) =>
    Object.fromEntries(
      Object.entries(message).filter(([field]) => field !== 'gameStateId' && field !== 'msgId'),
    )
  // The replayed match must stand where the saved one did when the player answered: the same
  // request, state id and board. The answer and later inputs follow before any resync, so they
  // answer the requests they were given.
  let checkpoint = null as SavedCheckpoint | null
  const verify = (target: NonNullable<ReplayPlan['target']>, random: number | undefined) => {
    const check = frames.check()
    // The same engine sent the same bytes. Other bytes can still be the same game: a settings reply
    // at another point of a computer turn renumbers the messages after it. The board then decides.
    const same = !crossBuild && target.check?.version === 1 && target.check.frames === check?.frames
    const request = same
      ? history.find((message) => message.msgId === target.request.msgId)
      : plan.verifyReopened
        ? latestDecision(history)
        : [...history].reverse().find((message) => message.type === target.request.type)
    if (
      !request ||
      (!same &&
        (((crossBuild || plan.verifyReopened) &&
          (request.msgId !== target.request.msgId ||
            request.gameStateId !== target.request.gameStateId)) ||
          JSON.stringify(decision(request)) !== JSON.stringify(decision(target.request))))
    ) {
      throw requestDiffers(target.request.type, history)
    }
    const stateId = history.reduce(
      (latest, message) => Math.max(latest, message.gameStateId ?? 0),
      0,
    )
    if (stateId !== target.stateId) {
      throw differs('checkpoint-state-id-differs', {
        phase: 'checkpoint',
        expected: target.stateId,
        actual: stateId,
      })
    }
    const fingerprint = stateFingerprint(history)
    if (!same && target.fingerprint !== fingerprint) {
      throw differs('state-differs')
    }
    // The board shows the visible zones only: a shuffle or an AI's random pick can differ with
    // the board still the same, and would show up turns later. The engine waits for the answer
    // here, so its stream stands where it stood when the answer arrived.
    if (target.random != null && random !== target.random) {
      throw differs('random-differs')
    }
    // As this page and this engine see it, for the next resume.
    checkpoint = {
      request,
      stateId,
      fingerprint,
      check,
      random: target.random ?? undefined,
      inputCount: sentCount,
    }
  }
  /** The page's half of a copied engine: all it saw, in the order it saw it. */
  const rewind = async ({ engine: copy, answerAt }: NonNullable<ReplayPlan['copy']>) => {
    for (const event of copy.tape) {
      if ('frame' in event) {
        match.source.receiveFrame(event.frame)
        continue
      }
      await match.source.flush()
      assertHealthy()
      if (target && sentCount === answerAt) {
        verify(target, event.random)
      }
      sentCount++
      sentBytes.push(event.sent)
      collector.outgoing(event.sent)
      collector.inputArrived(event.sent, event.random)
    }
    await match.source.flush()
    assertHealthy()
    if ((await engine.randomPosition()) !== copy.random) {
      throw differs('random-differs')
    }
    onProgress(++done, total)
  }
  if (plan.copy) {
    await rewind(plan.copy)
  }
  await replay(plan.copy ? plan.prefix : [RESYNC, ...plan.prefix])
  if (target && !checkpoint) {
    verify(target, target.random == null ? undefined : await engine.randomPosition())
  }
  const checkpointEnd = history.length
  await replay(plan.tail, crossBuild ? (target?.random ?? undefined) : undefined)
  const answered = await lastAnswered(sentBytes)
  // A send can return before the engine finishes the move. Do not split the
  // state that follows it into the reconnect stream, or switch off replay cuts
  // while the engine is still using them.
  while (answered && answered >= latestReplyTo && !finished) {
    assertHealthy()
    try {
      await untilAborted(new Promise<void>((resolve) => (wake = resolve)), signal)
    } finally {
      wake = undefined
    }
  }
  assertHealthy()
  // The replayed cuts sit where the replay ends: it emits none of its own.
  collector.continueAiCuts(plan.aiCuts)
  if (plan.aiCuts) {
    // The recorded match is rebuilt; later decisions are the device's own.
    if (await engine.liveAiClock()) {
      throw differs('ai-search-unrepeatable')
    }
  }
  // A second handshake makes the engine send the whole board again: the resync.
  hydrating = true
  collector.markResume()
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
    throw differs(full ? 'reconnect-state-id-differs' : 'reconnect-state-missing', {
      phase: 'reconnect',
      expected: lastStateId + 1,
      actual: full?.gameStateId,
    })
  }
  // Nothing else compares a copied engine's own board and choice with those the player saw.
  if (plan.copy) {
    // The opening board lists the sideboard without its cards; the board sent again has them.
    if (stateFingerprint(resync, false) !== stateFingerprint(history, false)) {
      throw differs('state-differs')
    }
    const seen = latestDecision(
      [...history, ...batches.slice(0, resyncIndex).flatMap((batch) => batch.messages)],
      ANSWERED_REQUEST_TYPES,
    )
    // One already answered is no longer open, and the engine then has none to send again.
    const open = seen && seen.msgId !== answered ? seen : undefined
    const reopened = latestDecision(resync, ANSWERED_REQUEST_TYPES)
    if (JSON.stringify(open && decision(open)) !== JSON.stringify(reopened && decision(reopened))) {
      throw requestDiffers(open?.type, resync)
    }
  }
  if (crossBuild) {
    const next = latestDecision(history.slice(checkpointEnd))
    const reopened = latestDecision(resync)
    if (
      !next ||
      !reopened ||
      full.gameStateMessage?.gameInfo?.stage === GameStage.GameOver ||
      (next.msgId ?? 0) <= (target?.request.msgId ?? 0) ||
      JSON.stringify(decision(next)) !== JSON.stringify(decision(reopened))
    ) {
      throw differs('cross-build-next-decision-unverified')
    }
    if (collector.snapshot('saved').status?.truncated) {
      throw differs('journal-truncated')
    }
  }
  // The request open after the replay, as the resync sent it again.
  const request =
    target && plan.tail.length === 0
      ? (resync.find((message) => message.type === target.request.type) ?? null)
      : null
  if (
    plan.verifyReopened &&
    (!target ||
      !request ||
      request !== latestDecision(resync) ||
      JSON.stringify(decision(request)) !== JSON.stringify(decision(target.request)))
  ) {
    throw requestDiffers(target?.request.type, resync)
  }
  return { collector, history, batches, frames, request, checkpoint }
}

/** The request the last answer among `sent` names; 0 without one. A settings change answers none. */
async function lastAnswered(sent: Uint8Array[]): Promise<number> {
  for (let at = sent.length - 1; at >= 0; at--) {
    const input = await greInput(sent[at]!)
    if (input?.respId && !input.setSettingsReq) {
      return input.respId
    }
  }
  return 0
}

/** Journal messages are stored decoded GRE messages; the journal itself is untyped JSON. */
function isGreMessage(value: unknown): value is GREToClientMessage {
  return isRecord(value)
}

/**
 * Compare the board without request actions. The pending decision has its own check,
 * and the stream can retain an earlier actions request after the player has answered it.
 */
function stateFingerprint(messages: GREToClientMessage[], withSideboard = true): string {
  const state = messages.reduce(
    (previous, { gameStateMessage }) =>
      gameStateMessage ? applyGsm(previous, gameStateMessage) : previous,
    EMPTY_GAME_STATE,
  )
  return fingerprintState(state, withSideboard)
}

/** The checkpoint board and sideboard without presentation-only cues. */
export function fingerprintState(state: GameState, withSideboard = true): string {
  // Inspectable cards read hidden zones, where an incremental stream keeps what a full state omits.
  const { inspectableCards: _inspectable, ...board } = buildBoardProjection(state, new Map(), false)
  return JSON.stringify(
    {
      board: withSideboard ? board : { ...board, sideboard: undefined },
      turn: state.turn,
      persistentAnnotations: state.persistentAnnotations,
      gameOver: state.gameOver,
      outcome: state.outcome,
    },
    (field, value: unknown) => {
      if (field === 'activeTrample') {
        return undefined
      }
      // Older checkpoints store the target number. The board already includes the seats and objects.
      if (field === 'attachedTo' && isRecord(value)) {
        return value['seatId'] ?? value['instanceId']
      }
      return value instanceof Map
        ? [...value.entries()].sort(([a], [b]) => Number(a) - Number(b))
        : isRecord(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value
    },
  )
}
