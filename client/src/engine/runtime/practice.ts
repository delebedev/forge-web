import {
  ActionType,
  ClientMessageType,
  MulliganOption,
  type ClientToGREMessage,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { PriorityController } from '@engine/priority/priority'
import type { TranscriptBundle } from '@engine/replay/gre-transcript'
import { GameLog } from '@engine/state/game-log'
import { applyGsm, EMPTY_GAME_STATE, isFullFrame } from '@engine/state/gre-accumulator'
import { designatedCommanders } from '@engine/state/seat-state'
import { viewerAnnotations } from '@engine/state/game-events'
import { BrowserEngine } from '@engine/worker/browser-engine'
import {
  cutsBefore,
  journalPlan,
  replayBrowserMatch,
  replayInputs,
  sentEvents,
} from '@engine/worker/browser-match-recovery'
import { DECISION_REQUEST_TYPES } from '@engine/wire/gre-decisions'
import { browserLaunch } from './browser-launch'
import { GameReleases } from './game-releases'
import { GreStore } from './gre-store'
import type { GreStartConfig } from './start'

export type Moment = {
  owner: string
  frame: number
  turn: number
  action: string
  image?: string | null
  kind: 'Cast' | 'Play' | 'Activate' | 'quiet' | 'choice' | 'event' | 'result' | 'action' | 'view'
  grpId?: number
  coachable?: boolean
  responseType?: number
  eventId?: number
  stateId?: number
  answer?: number
  reason?: string
}

function describe(
  input: ClientToGREMessage,
  journal: TranscriptBundle,
): Pick<Moment, 'kind' | 'action'> {
  const action = input.performActionResp?.actions?.[0]
  if (action) {
    const name = journal.cards[String(action.grpId)]?.name
    switch (action.actionType) {
      case ActionType.Pass:
        return { kind: 'quiet', action: 'Passed priority' }
      case ActionType.Play:
        return { kind: 'Play', action: name ? 'Played ' + name : 'Played a land' }
      case ActionType.ActivateMana:
        return { kind: 'quiet', action: name ? 'Tapped ' + name : 'Made mana' }
      case ActionType.Activate:
        return { kind: 'Activate', action: name ? 'Activated ' + name : 'Activated an ability' }
      case ActionType.Cast:
        return { kind: 'Cast', action: name ? 'Cast ' + name : 'Cast a spell' }
      case ActionType.MakePayment:
        return { kind: 'quiet', action: 'Paid a cost' }
      default:
        return { kind: 'action', action: name ?? 'Used an action' }
    }
  }
  if (input.type === ClientMessageType.SubmitAttackersReq) {
    return { kind: 'action', action: 'Confirmed attacks' }
  }
  if (input.type === ClientMessageType.SubmitBlockersReq) {
    return { kind: 'action', action: 'Confirmed blocks' }
  }
  if (input.type === ClientMessageType.SubmitTargetsReq) {
    return { kind: 'action', action: 'Confirmed targets' }
  }
  if (input.searchResp || input.searchFromGroupsResp) {
    return { kind: 'action', action: 'Searched the library' }
  }
  if (input.castingTimeOptionsResp) {
    return { kind: 'choice', action: 'Chose casting options' }
  }
  if (input.effectCostResp) {
    return { kind: 'choice', action: 'Chose a cost' }
  }
  if (input.selectReplacementResp) {
    return { kind: 'choice', action: 'Chose a replacement effect' }
  }
  if (input.numericInputResp) {
    return { kind: 'choice', action: 'Chose a number' }
  }
  if (input.optionalResp) {
    return { kind: 'action', action: 'Answered a question' }
  }
  if (input.performAutoTapActionsResp) {
    return { kind: 'quiet', action: 'Paid mana' }
  }
  if (input.mulliganResp) {
    return {
      kind: 'action',
      action:
        input.mulliganResp.decision === MulliganOption.Mulligan
          ? 'Took a mulligan'
          : 'Kept the hand',
    }
  }
  if (input.declareAttackersResp) {
    return { kind: 'choice', action: 'Chose attackers' }
  }
  if (input.declareBlockersResp) {
    return { kind: 'choice', action: 'Chose blockers' }
  }
  if (input.selectTargetsResp) {
    return { kind: 'choice', action: 'Chose targets' }
  }
  if (input.assignDamageResp) {
    return { kind: 'action', action: 'Assigned damage' }
  }
  if (input.orderResp) {
    return { kind: 'choice', action: 'Chose an order' }
  }
  if (input.selectNResp) {
    return { kind: 'action', action: 'Selected cards' }
  }
  return { kind: 'action', action: 'Made a choice' }
}

/** An answer occurrence identifies a stop even when several choices share the same turn and phase. */
export async function reviewMoments(journal: TranscriptBundle): Promise<Moment[]> {
  const sent = sentEvents(journal)
  const inputs = await replayInputs(sent.map((s) => s.bytes))
  const events: Moment[] = []
  const log = new GameLog()
  const meta = new Map(Object.entries(journal.cards).map(([id, card]) => [Number(id), card]))
  const turns = new Map<number, Moment[]>()
  let state = EMPTY_GAME_STATE
  const names = new Map<number, string>()
  let owner = 'You'
  let frame = 0,
    turn = 0,
    request = 0,
    index = 0
  for (const [batchIndex, batch] of journal.batches.entries()) {
    for (const raw of batch.messages) {
      frame++
      const message = raw as GREToClientMessage
      if (message.gameStateMessage) {
        const previous = state
        state = applyGsm(state, message.gameStateMessage)
        log.append(previous, state, isFullFrame(previous, message.gameStateMessage))
        const seats = [...state.tables.players.keys()]
        if (journal.context?.gameType === 'commander' && names.size < seats.length) {
          const rows = viewerAnnotations(state, [...state.persistentAnnotations.values()])
          for (const leader of designatedCommanders(rows, seats)) {
            const name = journal.cards[String(leader.grpId)]?.name
            if (name) {
              names.set(leader.commanderSeatId, name.split(',')[0]!)
            }
          }
        }
      }
      if (message.gameStateMessage?.turnInfo) {
        turn = state.turn.turnNumber
        const seat = state.turn.activeSeatId
        owner =
          seat === journal.viewerSeatId
            ? 'You'
            : (names.get(seat) ?? (state.tables.players.size > 2 ? 'Seat ' + seat : 'Opponent'))
      }
      if (message.gameStateMessage) {
        for (const row of log.snapshot(meta, state.gameStateId, events.at(-1)?.eventId)) {
          events.push({
            frame,
            owner,
            turn: row.turn,
            kind: row.ownAction ?? 'event',
            grpId: row.grpId,
            eventId: row.id,
            stateId: row.stateId,
            action: row.text,
            image: row.grpId ? journal.cards[String(row.grpId)]?.imageUrl : undefined,
          })
        }
      }
      if (message.msgId && DECISION_REQUEST_TYPES.has(message.type ?? 0)) {
        request = message.msgId
      }
    }
    if (!turns.has(turn)) {
      turns.set(turn, [])
    }
    const stops = turns.get(turn)!
    if (!stops[0]?.answer) {
      stops[0] = {
        frame,
        owner,
        turn,
        kind: 'view',
        action: 'View board',
        reason: turn
          ? 'No recorded choice on this turn.'
          : 'Make your first choice to start practicing.',
      }
    }
    while (index < sent.length && sent[index]!.event.batchIndex <= batchIndex) {
      const { event, seq } = sent[index]!
      const input = inputs[index++]?.gre
      if (!input?.respId || input.respId !== request || input.setSettingsReq) {
        continue
      }
      const reason =
        journal.status?.truncated ||
        event.random == null ||
        !journal.context?.engineBuild ||
        !cutsBefore(journal, seq)
          ? 'This recording is missing timing or game data.'
          : undefined
      if (!stops[0]?.answer) {
        stops.length = 0
      }
      stops.push({
        frame,
        owner,
        turn,
        ...describe(input, journal),
        coachable: !!(
          input.declareAttackersResp ||
          input.declareBlockersResp ||
          input.castingTimeOptionsResp ||
          input.effectCostResp ||
          input.performAutoTapActionsResp ||
          input.numericInputResp ||
          input.selectTargetsResp
        ),
        responseType: input.type,
        grpId: input.performActionResp?.actions?.[0]?.grpId,
        image: journal.cards[String(input.performActionResp?.actions?.[0]?.grpId)]?.imageUrl,
        answer: seq,
        reason,
      })
    }
  }
  if (state.gameOver && turns.has(turn)) {
    const stops = turns.get(turn)!
    if (!stops[0]?.answer) {
      stops.length = 0
    }
    stops.push({
      frame,
      turn,
      owner,
      kind: 'result',
      action: state.outcome?.title ?? 'Game over',
      reason: 'Final position. Select an earlier move to practice.',
    })
  }
  if (!turn && turns.size === 1) {
    return turns.get(0) ?? []
  }
  const covered = new Set(events.map((e) => e.turn))
  const choices = [...turns.values()]
    .flat()
    .filter((m) => m.answer || (m.turn && (m.kind === 'result' || !covered.has(m.turn))))
  return [...events.filter((e) => e.turn), ...choices].sort((a, b) => a.frame - b.frame)
}

/** Only the practice worker sees the replay prefix. The live session stays mounted and owns its save. */
export async function openPractice(
  config: GreStartConfig,
  journal: TranscriptBundle,
  answer: number,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
  observer?: { responseSent: () => void; stopped: () => void },
  releases = new GameReleases(),
) {
  if (config.privateMatch || config.execution !== 'browser' || !Number.isSafeInteger(config.seed)) {
    throw Error('Unavailable game')
  }
  const plan = await journalPlan(journal, answer)
  signal.throwIfAborted()
  if (!plan.aiCuts || plan.target?.random == null) {
    throw Error('Incomplete recording')
  }
  const store = GreStore.practice(observer?.responseSent)
  const engine = new BrowserEngine(
    (event) => {
      if (event.event === 'error' && store.connected && !signal.aborted) {
        store.disconnect()
        observer?.stopped()
      }
    },
    undefined,
    undefined,
    () => releases.releaseFor(plan.engineBuild),
  )
  const priority = new PriorityController(store)
  const dispose = () => {
    store.clearSession()
    engine.dispose()
  }
  signal.addEventListener('abort', dispose, { once: true })
  try {
    const launch = { ...config, matchId: crypto.randomUUID() }
    const match = await engine.createMatch(...browserLaunch(launch, plan.aiCuts))
    const recovered = await replayBrowserMatch(engine, match, launch, plan, signal, progress)
    signal.throwIfAborted()
    store.connectSource(
      match.source,
      {
        matchId: match.matchId,
        gameType: config.gameType,
        fetchCardMeta: (ids) => engine.fetchCardMeta(ids),
      },
      recovered,
    )
    if (priority.passing) {
      await priority.cancelYield()
    }
    const restoredKey =
      recovered.request && [recovered.request.gameStateId, recovered.request.msgId].join(':')
    const ask = () => engine.advice(store.viewerSeatId)
    return { store, priority, restoredKey, ask }
  } catch (error) {
    signal.removeEventListener('abort', dispose)
    dispose()
    throw error
  }
}
