import type { SoundCue } from '@features/match/board/sound-cues'
import { pendingChances, pendingHits } from '@features/match/board/DamageNumbers'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import {
  COMBAT_MS,
  type Payment,
  presentationZoneDuration,
  type PresentationZone,
  STACK_ABILITY_DWELL_MS,
  TAP_DWELL_MS,
} from '@engine/state/presentation-policy'
import type { Presentation } from './session'
import { GameObjectType } from '@engine/generated/gre'
import { battlefieldOf, isLand } from '@features/match/board/board-derive'
export type Strike = {
  attacker: number
  blockers: number[]
  target: number | 'human-life' | 'enemy-life' | `opponent-${number}-life`
}
export type Transfer = {
  from?: number
  to?: number
  zone: PresentationZone | 'token'
  own: boolean
  seatId?: number
  duration: number
}

function seatZones(s: BoardSnapshot) {
  return (
    s.seatBoards?.map((seat) => ({
      id: seat.player.seatId,
      graveyard: seat.graveyard,
      exile: seat.exile,
      command: seat.commanders,
    })) ?? [
      { id: s.viewerSeatId, graveyard: s.graveyard, exile: s.exile, command: s.commandZone ?? [] },
      {
        id: s.opponentSeatId,
        graveyard: s.opponentGraveyard,
        exile: s.opponentExile,
        command: s.opponentCommandZone ?? [],
      },
    ]
  )
}

// The presentation cursor can fold an entire resolution into the final
// snapshot. Use visible endpoints only. An instance id can change on crossing
// zones, so require a unique public match before joining different ids.
export function transfers(before: BoardSnapshot, after: BoardSnapshot) {
  if (
    !before.turnNumber ||
    before.prompt?.kind === 'mulligan' ||
    after.prompt?.kind === 'mulligan' ||
    after.presentation?.openingBatch
  ) {
    return []
  }
  const moves =
    after.presentation?.seq !== before.presentation?.seq ? (after.presentation?.moves ?? []) : []
  const out: Transfer[] = []
  const held = (s: BoardSnapshot) => battlefieldOf(s).flatMap((c) => c.exiledCards ?? [])
  const visible = (s: BoardSnapshot) => [...battlefieldOf(s), ...held(s), ...s.hand]
  // A card exiled by a permanent goes under it, not to the exile pile.
  const holding = new Set(held(after).map((c) => c.instanceId))
  const old = visible(before),
    next = visible(after)
  function missing(a: typeof old, b: typeof old) {
    const ids = new Set(b.map((c) => c.instanceId))
    return a.filter((c) => !ids.has(c.instanceId))
  }
  const removed = missing(old, next)
  function origin(c: (typeof old)[number]) {
    const prior = moves.find((m) => !m.hidden && m.instanceId === c.instanceId)?.previousInstanceId
    if (prior != null && removed.some((v) => v.instanceId === prior)) {
      return out.some((t) => t.from === prior) ? undefined : prior
    }
    const possible = removed.filter(
      (v) =>
        v.instanceId === c.instanceId ||
        (c.grpId > 0 && v.grpId === c.grpId && !v.faceDown && !c.faceDown),
    )
    const id = possible.length === 1 ? possible[0].instanceId : undefined
    return out.some((t) => t.from === id) ? undefined : id
  }
  const beforeZones = seatZones(before)
  for (const zones of seatZones(after)) {
    const prior = beforeZones.find((s) => s.id === zones.id)
    if (!prior) {
      continue
    }
    const own = zones.id === after.viewerSeatId
    for (const zone of ['graveyard', 'exile', 'command'] as const) {
      const cards = missing(zones[zone], prior[zone])
      for (const c of cards) {
        const move = moves.find((m) => m.instanceId === c.instanceId && m.to === zone)
        if (
          move?.hidden ||
          move?.from === 'stack' ||
          before.stack.some((s) => s.instanceId === c.instanceId)
        ) {
          continue
        }
        const from = origin(c)
        if (from == null) {
          continue
        }
        out.push({
          from,
          ...(holding.has(c.instanceId) && { to: c.instanceId }),
          zone,
          own,
          ...(after.seatBoards && { seatId: zones.id }),
          duration: presentationZoneDuration(
            move?.category ??
              (zone === 'exile'
                ? 'Exile'
                : before.hand.some((h) => h.instanceId === from)
                  ? 'Discard'
                  : 'Destroy'),
          ),
        })
      }
    }
  }
  for (const c of missing(after.hand, before.hand)) {
    const move = moves.find((m) => m.instanceId === c.instanceId && m.to === 'hand')
    // Cancelling a targeting draft restores the hand immediately. There
    // is no trip from a zone button and the card can be cast again at once.
    if (move?.from === 'stack' || before.stack.some((item) => item.instanceId === c.instanceId)) {
      continue
    }
    const from = move?.hidden ? undefined : origin(c)
    const drawn = after.viewer.libraryCount < before.viewer.libraryCount
    if (!move && !drawn && from == null) {
      continue
    }
    out.push({
      from,
      to: c.instanceId,
      zone: from != null || move?.from === 'battlefield' ? 'hand' : (move?.from ?? 'library'),
      own: true,
      duration: presentationZoneDuration(move?.category ?? (from != null ? 'Bounce' : 'Draw')),
    })
  }
  for (const m of moves) {
    if (m.to !== 'hand' || m.toOwnerSeatId === after.viewerSeatId || m.from !== 'battlefield') {
      continue
    }
    // A concealed move carries no identity. Only use the public piece
    // if the movement itself identifies it.
    const source = removed.find((c) => c.instanceId === m.instanceId)
    out.push({
      from: source?.instanceId,
      zone: 'hand',
      own: false,
      ...(after.seatBoards && { seatId: m.toOwnerSeatId }),
      duration: presentationZoneDuration(m.category),
    })
  }
  const onField = battlefieldOf(before)
  for (const c of battlefieldOf(after)) {
    if (
      onField.some(
        (v) => v.instanceId === c.instanceId && v.controllerSeatId === c.controllerSeatId,
      )
    ) {
      continue
    }
    const prior = old.find((v) => v.instanceId === c.instanceId)
    const own = c.controllerSeatId === after.viewerSeatId
    const address = after.seatBoards ? { seatId: c.controllerSeatId } : {}
    if (prior && prior.controllerSeatId !== c.controllerSeatId) {
      out.push({
        from: prior.instanceId,
        to: c.instanceId,
        zone: 'battlefield',
        own,
        ...address,
        duration: presentationZoneDuration(),
      })
      continue
    }
    // A land never uses the stack, so a new land came from a hand or another
    // zone even when the cursor folded its step away. Other permanents travel
    // only on a move from outside the stack; a resolving one arrives from the
    // stack panel instead.
    const move = moves.find((m) => m.instanceId === c.instanceId && m.to === 'battlefield')
    const entered = move && move.from !== 'stack' && move.from !== 'battlefield'
    if (before.stack.some((s) => s.instanceId === c.instanceId) || !(isLand(c) || entered)) {
      if (!prior && c.objectType === GameObjectType.Token) {
        out.push({
          to: c.instanceId,
          zone: 'token',
          own,
          ...address,
          duration: presentationZoneDuration(),
        })
      }
      continue
    }
    out.push({
      from: before.hand.some((h) => h.instanceId === c.instanceId) ? c.instanceId : origin(c),
      to: c.instanceId,
      zone: 'battlefield',
      own,
      ...address,
      duration: presentationZoneDuration(move?.category ?? 'PlayLand'),
    })
  }
  return out
}

export type MotionFrame = {
  resolving: number[]
  payments: Payment[]
  hits: ReturnType<typeof pendingHits>
  chances: ReturnType<typeof pendingChances>
  transfers: Transfer[]
  strikes: Strike[]
  timing: typeof timings
  cues: SoundCue[]
}
type Effects = { reset(): void; stage(frame: MotionFrame): void }

const timings = {
  place: 160,
  land: presentationZoneDuration('PlayLand'),
  combat: COMBAT_MS,
  tap: TAP_DWELL_MS,
  cast: presentationZoneDuration('CastSpell'),
  resolve: presentationZoneDuration('Resolve'),
  ability: STACK_ABILITY_DWELL_MS,
}

// Damage can remove an attacker and its blocker in the same update. Keep the
// confirmed assignments from the preceding board, never a selection draft.
function assignments(board: BoardSnapshot, sources: number[]) {
  const cards = battlefieldOf(board)
  const strikes: Strike[] = []
  for (const c of cards) {
    if (!c.attacking || !c.attackTargetId) {
      continue
    }
    const blockers = cards
      .filter((b) => b.blocking?.includes(c.instanceId))
      .map((b) => b.instanceId)
    if (!sources.includes(c.instanceId) && !blockers.some((id) => sources.includes(id))) {
      continue
    }
    if (c.blocked && !blockers.length) {
      continue
    }
    const target: Strike['target'] =
      c.attackTargetId === board.viewerSeatId
        ? 'human-life'
        : board.seatBoards?.some((s) => s.player.seatId === c.attackTargetId)
          ? `opponent-${c.attackTargetId}-life`
          : c.attackTargetId === board.opponent?.seatId
            ? 'enemy-life'
            : c.attackTargetId
    strikes.push({ attacker: c.instanceId, blockers, target })
  }
  return strikes
}

export function createPresentation(
  audio: Pick<Presentation, 'reset'> & { observe(board: BoardSnapshot): SoundCue[] },
  effects: Effects,
): Presentation {
  let previous: BoardSnapshot | undefined
  function reset() {
    previous = undefined
    effects.reset()
    audio.reset()
  }
  return {
    reset,
    observe(live) {
      if (document.hidden || !live.connected) {
        return reset()
      }
      if (live.silentNavigation) {
        reset()
        previous = live
        audio.observe(live)
        return
      }
      if (previous && previous.motionGeneration !== live.motionGeneration) {
        reset()
      }
      const cues = audio.observe(live)
      let strikes: Strike[] = []
      const frame = live.presentation
      const contact = frame?.contact
      if (contact && contact.seq !== previous?.presentation?.contact?.seq) {
        strikes = assignments(live, contact.sources)
      } else if (
        previous &&
        frame &&
        !contact &&
        previous.presentation?.seq !== frame.seq &&
        previous.presentation?.contact?.seq !== frame.seq
      ) {
        // A saved replay or an interrupted passage can arrive at the hit directly.
        const sources = frame.hints.flatMap((h) => (h.combatSourceId ? [h.combatSourceId] : []))
        if (sources.length) {
          strikes = assignments(previous, sources)
        }
      }
      // A batch can end after the cast hint. A newly visible opponent
      // spell still has a definite place in the shared picture and sound.
      const top = live.stack[0]
      if (
        previous &&
        top &&
        top.controllerSeatId !== live.viewerSeatId &&
        top.objectType !== GameObjectType.TriggerHolder &&
        !previous.stack.some((c) => c.instanceId === top.instanceId)
      ) {
        const cue = top.objectType === GameObjectType.Ability ? 'ability' : 'cast'
        if (!cues.includes(cue)) {
          cues.push(cue)
        }
      }
      effects.stage({
        resolving:
          frame && previous?.presentation?.seq !== frame.seq
            ? frame.hints.flatMap((h) => (h.kind === 'resolve' ? h.affectedIds : []))
            : [],
        payments:
          frame && previous?.presentation?.seq !== frame.seq ? (frame.payments?.slice() ?? []) : [],
        hits: frame ? pendingHits(frame, previous?.presentation?.seq) : [],
        chances: frame ? pendingChances(frame, previous?.presentation?.seq) : [],
        strikes,
        timing: timings,
        cues,
        transfers: previous ? transfers(previous, live) : [],
      })
      previous = live
    },
  }
}
