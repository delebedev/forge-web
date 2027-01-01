import type { OptionalActionPromptView } from '@engine/state/gre-prompt-types'
import { actionCardIds, isMana } from '@features/match/board/board-derive'
import { payPreviewOf } from '@features/match/board/pay-preview'
import { nonHandActionEntries } from '@features/match/board/non-hand-actions'
import { type TableBoard } from './session'
import {
  attackRefusal,
  requiredAttackLabel,
  requiredAttackText,
} from '@engine/runtime/prompts/attackers'
import { sharedAttackChoices, opposingZones, type turnDecision, turnFacts } from './turns'
import { offerOf } from './casting'
import { ActionType } from '@engine/generated/gre'
import { submitsNoTargets, targetCountText } from '@engine/runtime/prompts/targeting'
import { actionVerb } from '@engine/state/game-events'
import { singleCastPrice, legalActionKey, type CardView } from '@engine/state/gre-view-types'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { commanderLabel, type PlayerNames, shortName, teammate, turnText } from './player-names'
import { controllerLabel, stackEntries, stackTargetNames } from './stack'
import type { SeatBoard } from '@engine/state/gre-projection'
import { card, type Card, battlefield, seatDetails } from './cards'
export type Seat = 'self' | 'opponent'
type Pair = [number, number]
type Phase = ReturnType<typeof turnDecision>

/** A seat with the name its player goes by at a private table. */
export type NamedSeat = SeatBoard & { person?: string }

export function seatName(seat: NamedSeat) {
  return seat.person || commanderLabel(seat)
}

/** The opponent whose plate or zones are shown, where a duel's texts say "Opponent". */
export function opponentName(scene: Pick<Scene, 'names' | 'opponentSeatId'>, unnamed = 'Opponent') {
  return scene.names?.get(scene.opponentSeatId) ?? unnamed
}

function zonePiles(board: TableBoard, spectator: boolean, seatNames: ReadonlyMap<number, string>) {
  const views = board.seatBoards?.length
    ? board.seatBoards
    : [
        {
          player: board.viewer,
          libraryTop: board.libraryTop,
          graveyard: board.graveyard,
          exile: board.exile,
        },
        {
          player: board.opponent,
          libraryTop: board.opponentLibraryTop,
          graveyard: board.opponentGraveyard,
          exile: board.opponentExile,
        },
      ]
  return views.flatMap(({ player, libraryTop, graveyard, exile }) => {
    if (!player) {
      return []
    }
    const id = player.seatId
    const own = id === board.viewerSeatId
    const owner =
      own && !spectator ? 'Your' : controllerLabel(id, board.viewerSeatId, spectator, seatNames)
    // The snapshot only supplies an authorized library top. Never promote a
    // known card from farther down a pile into an unknown first position.
    const zones = [
      ['Library', player.libraryCount, libraryTop ? [libraryTop] : []],
      ['Graveyard', player.graveyardCount, graveyard],
      ['Exile', player.exileCount, exile],
    ] as const
    return zones.map(([name, count, views]) => {
      const cards = views.map(card)
      const first = name === 'Library' || cards.length === count ? cards[0] : undefined
      const top = first?.view.faceDown ? undefined : first
      return { id, own, owner, name, count, cards, top, key: id + '-' + name.toLowerCase() }
    })
  })
}
export type ZonePile = ReturnType<typeof zonePiles>[number]

export function project(
  board: TableBoard,
  phase: Phase,
  message: string,
  mulligans = 0,
  paymentHint?: string,
  spectator = false,
  names?: PlayerNames,
) {
  const seats: NamedSeat[] = (board.seatBoards ?? []).map((seat) => {
    const person = names?.get(seat.player.seatId)
    return person ? { ...seat, person } : seat
  })
  if (seats.length) {
    board = {
      ...board,
      opponentBattlefield: opposingZones(board, 'battlefield'),
    }
  }
  const activeOpponent = seats.find((s) => !s.player.isViewer && s.player.isActive)
  const { prompt } = board
  const draft = prompt?.kind === 'blockers' ? prompt : null
  const target = phase === 'target' && prompt?.kind === 'targets' ? prompt : null
  const legal: Pair[] = []
  const pairs: Pair[] = []
  if (draft) {
    for (const row of draft.blockers) {
      for (const a of row.attackers) {
        const pair: Pair = [row.blockerInstanceId, a.attackerInstanceId]
        legal.push(pair)
        if (a.selected) {
          pairs.push(pair)
        }
      }
    }
  } else {
    for (const c of [...board.battlefield, ...board.opponentBattlefield]) {
      for (const id of c.blocking ?? []) {
        pairs.push([c.instanceId, id])
      }
    }
  }
  const offers = phase === 'priority' ? plays(board) : []
  const heldCard = (c: CardView): Card => {
    const actions = offers.filter((a) => a.instanceId === c.instanceId)
    return {
      ...card(c),
      payment: payPreviewOf(actions),
      offeredCost: singleCastPrice(c, actions),
    }
  }
  const outside = nonHandActionEntries(board)
    .sort((a, b) => Number(a.zone === 'Command zone') - Number(b.zone === 'Command zone'))
    .map((entry) => ({
      ...heldCard(
        board.commandZone?.find((c) => c.instanceId === entry.card.instanceId) ?? entry.card,
      ),
      outsideActions: entry.actions,
      outsideOffer: entry.actions.length === 1 ? outsideOffer(entry.actions[0]) : undefined,
      zone:
        entry.zone === 'Opponent hand' && names?.has(entry.card.controllerSeatId)
          ? names.get(entry.card.controllerSeatId) + '’s hand'
          : entry.zone,
      zoneType: entry.zoneType,
    }))
  const faces = new Map(
    board.nonHandActionCards.map(({ action, card: c }) => [legalActionKey(action), c]),
  )
  const actions = offers.map((action) => {
    const face = faces.get(legalActionKey(action))
    return offerOf(action, face ? card(face).face : undefined)
  })
  const visible = new Set(
    [...board.hand, ...board.battlefield, ...board.opponentBattlefield].map((c) => c.instanceId),
  )
  for (const item of outside) {
    visible.add(item.id)
  }
  const { viewer, opponent } = board
  const group = phase === 'bottom' && prompt?.kind === 'group' ? prompt : null
  const choices = group?.groupCandidates ?? []
  const bottom = group?.mulliganBottom == null ? undefined : group.groupSpecs[group.mulliganBottom]
  const seatNames = new Map(
    seats.map((seat) => [
      seat.player.seatId,
      seat.player.isViewer && !spectator ? 'You' : seatName(seat),
    ]),
  )
  // A duel has no seats to name, only the other player.
  const labels = seats.length ? seatNames : (names ?? seatNames)
  // Where another seat's short name would read the same, the seat number shown
  // under each opponent's name, which also fits on a card.
  const shortNames = [...seatNames.values()].map(shortName)
  const nameSeat = (id: number) => {
    // The names at a private table already differ, and no part of one may be dropped.
    const person = names?.get(id)
    if (person) {
      return person
    }
    const name = seatNames.get(id)
    const short = name && shortName(name)
    return shortNames.filter((other) => other === short).length > 1 ? 'Seat ' + id : short
  }
  const emblems = seats.length
    ? seats.flatMap((s) => s.emblems)
    : [...(board.emblems ?? []), ...(board.opponentEmblems ?? [])]
  const effects = [
    ...emblems.map((source) => ({ source, label: 'Emblem', count: 1 })),
    ...(board.pendingEffects ?? []),
  ].map(({ source, label, count }) => ({
    card: card(source),
    label,
    count,
    owner: controllerLabel(source.controllerSeatId, board.viewerSeatId, spectator, labels),
  }))
  const targetNames = board.stack.length
    ? stackTargetNames(
        board.targetArrows,
        [
          ...board.battlefield,
          ...board.opponentBattlefield,
          ...board.stack,
          ...board.graveyard,
          ...opposingZones(board, 'graveyard'),
          ...board.exile,
          ...opposingZones(board, 'exile'),
          ...board.hand,
        ],
        spectator,
        seatNames,
        names?.get(board.opponentSeatId),
        names?.get(board.viewerSeatId),
      )
    : undefined
  const attacks = sharedAttackChoices(board)
  const viewerName = names?.get(board.viewerSeatId)
  const stack = stackEntries(
    board.stack,
    board.viewerSeatId,
    targetNames,
    prompt?.kind === 'targets' ? prompt : undefined,
    spectator,
    labels,
  ).map((entry) =>
    names && (viewerName || !entry.mine)
      ? { ...entry, seat: undefined, player: entry.owner }
      : entry,
  )
  const top = stack[0]
  const rival = activeOpponent
    ? seatName(activeOpponent)
    : (names?.get(board.opponentSeatId) ?? 'Opponent')
  const teammateSeatId = teammate(board)?.player.seatId
  const myTurn =
    board.activeSeatId === board.viewerSeatId ||
    (teammateSeatId != null && board.activeSeatId === teammateSeatId)
  const ready = phase === 'mulligan' && prompt?.kind === 'mulligan' && !prompt.waiting
  const untapSource =
    phase === 'optional' && prompt?.kind === 'optionalAction' && prompt.untapTargetId
  const untapLinks = untapSource
    ? [...board.battlefield, ...board.opponentBattlefield].flatMap((card) =>
        !card.faceDown &&
        card.instanceId !== untapSource &&
        card.permanentEffects?.some(
          ({ targeted, source }) => targeted && source.instanceId === untapSource,
        )
          ? [{ from: untapSource, to: card.instanceId }]
          : [],
      )
    : []
  return {
    phase,
    names,
    rival,
    viewerName,
    playerLinks: [...board.battlefield, ...board.opponentBattlefield].flatMap((card) => {
      if (card.attachedTo?.kind !== 'player' || card.faceDown) {
        return []
      }
      const to = card.attachedTo.seatId
      const name = nameSeat(to) ?? controllerLabel(to, board.viewerSeatId, spectator, labels)
      return [
        {
          from: card.instanceId,
          to,
          own: card.controllerSeatId === board.viewerSeatId,
          label: 'Attached to ' + (to === board.viewerSeatId && !spectator ? 'you' : name),
        },
      ]
    }),
    untapLinks,
    teammateSeatId,
    turnTitle: turnText(board, names),
    shortTurnTitle:
      !teammateSeatId && activeOpponent
        ? (nameSeat(activeOpponent.player.seatId) ?? rival) + '’s turn'
        : undefined,
    // Out of a game that others are still playing.
    out: !!names && !spectator && !!board.viewer.eliminated,
    links: board.targetArrows
      .filter((a) => a.kind === 'targetSpec')
      .map((a): { from: number; to: number | Seat } => ({
        from: Number(a.from),
        to: a.to === 'self' || a.to === 'opponent' ? a.to : Number(a.to),
      })),
    promptKind: prompt?.kind,
    recordedPrompt: spectator && phase === 'watch' ? prompt : null,
    blockEditKey:
      phase === 'block' && draft && (!draft.waiting || draft.awaitingEdit)
        ? `${board.motionGeneration}/${draft.interactionKey}`
        : undefined,
    singleBlockers: draft?.blockers.flatMap((row) =>
      row.maxAttackers === 1 ? [row.blockerInstanceId] : [],
    ),
    decisionKey: [
      board.motionGeneration,
      board.gameStateId,
      phase,
      prompt?.interactionKey,
      // A continuation can change Cancel into Confirm without a new request.
      target?.canSubmit,
      target?.candidates
        .filter((c) => c.selected)
        .map((c) => c.targetInstanceId)
        .join(','),
      ...offers.map(legalActionKey),
    ].join('/'),
    message,
    paymentHint,
    payingCost: prompt?.kind === 'selectN' && prompt.payingCost,
    selectionHeading: prompt?.kind === 'selectN' ? prompt.message : undefined,
    notice: board.actionNotice,
    manaHints: board.manaSourceHints ?? [],
    instruction: prompt?.instruction,
    viewerSeatId: board.viewerSeatId,
    opponentSeatId: board.opponentSeatId,
    seats: seats.map((seat) => ({ ...seat, compactName: nameSeat(seat.player.seatId) })),
    spectator,
    readOnly: false,
    step: board.stepName,
    next: board.nextStepName,
    stack,
    human: board.viewer.lifeTotal,
    enemy: board.opponent?.lifeTotal ?? 0,
    ...battlefield(board, seatNames, attacks),
    effects,
    hand: board.hand.map(heldCard),
    pairs,
    legal,
    targetProgress:
      target?.targetGroups && (target.targetGroups.length > 1 || target.targetGroups[0]!.max > 1)
        ? [
            targetCountText(target.targetGroups) + '.',
            target.distributes &&
              submitsNoTargets(target) &&
              `Choosing none distributes no ${target.distributes}.`,
            target.abilityText,
          ]
            .filter(Boolean)
            .join(' ')
        : undefined,
    targetsNone: !!target && submitsNoTargets(target),
    targets: target?.candidates.filter((c) => !c.isPlayer).map((c) => c.targetInstanceId) ?? [],
    busy:
      phase === 'watch' || !!prompt?.waiting || (phase === 'done' && !!board.presentation?.lagging),
    canSubmit: !!prompt?.canSubmit,
    canPass: phase === 'priority' && board.canPass,
    canCancel:
      !prompt?.waiting &&
      (!!target?.canCancel ||
        (phase === 'select' && prompt?.kind === 'selectN' && !!prompt.canCancel)),
    ...turnFacts(board, attacks),
    refusal: prompt?.kind === 'attackers' ? attackRefusal(prompt, nameSeat) : draft?.refusal,
    requirements: new Map<number, { met: boolean; text: string; label: string }>(
      prompt?.kind === 'attackers'
        ? (prompt.required ?? []).map((r) => [
            r.attackerInstanceId,
            {
              met: r.met,
              text: requiredAttackText(r, nameSeat),
              label: requiredAttackLabel(r, nameSeat),
            },
          ])
        : (draft?.required ?? []).map((r) => [r.instanceId, r]),
    ),
    passing: !!board.passing,
    manaSources: offers.filter(isMana).map((a) => a.instanceId),
    targetPrompt: target,
    choice: phase === 'choice' ? prompt : null,
    history: board.gameLog,
    outside,
    ownCommand: (board.commandZone ?? []).map(card),
    enemyCommand: (board.opponentCommandZone ?? []).map(card),
    actions,
    // A cast offered while an effect resolves: passing gives it up.
    freeCast: actions.filter((o) => board.freeCastOffers?.includes(legalActionKey(o.action))),
    otherActions: actions.filter((o) => !visible.has(o.id)),
    outcome: board.outcome,
    source: prompt?.source?.name || (prompt?.kind === 'selectN' ? undefined : top?.source.name),
    damage: prompt?.kind === 'assignDamage' ? prompt.damageAssigners : [],
    mulligans,
    // The optional request can name a different face or ability than the
    // stack object. A stack label alone never describes a yes/no choice.
    optional: prompt?.kind === 'optionalAction' ? optionalChoice(prompt, top?.source) : null,
    canMulligan: ready,
    bottomGroups: group,
    required: bottom?.lowerBound ?? 0,
    selected: target
      ? target.candidates.filter((c) => c.selected && !c.isPlayer).map((c) => c.targetInstanceId)
      : prompt?.kind === 'selectN'
        ? prompt.selectNCandidates.filter((c) => c.selected).map((c) => c.instanceId)
        : choices.filter((c) => c.selectedGroup === bottom?.index).map((c) => c.instanceId),
    selectionOutcome:
      prompt?.kind === 'selectN'
        ? (prompt.selectNCandidates.find((c) => c.selected)?.outcome ?? prompt.submitLabel)
        : undefined,
    declineSelection:
      phase === 'select' && prompt?.kind === 'selectN' && prompt.minSelect === 0
        ? (prompt.declineLabel ?? 'Choose none')
        : undefined,
    playable:
      phase === 'priority'
        ? actionCardIds(offers)
        : phase === 'select' && prompt?.kind === 'selectN'
          ? prompt.selectNCandidates.map((c) => c.instanceId)
          : choices.map((c) => c.instanceId),
    turn: board.turnNumber,
    turnHandoff: board.presentation?.turnHandoff,
    presentationSeq: board.presentation?.seq,
    contact: board.presentation?.contact,
    phaseName: board.phaseName,
    myTurn,
    ownDetails: seatDetails(board, true),
    enemyDetails: seatDetails(board, false),
    knownHand: board.opponentHand.map(card),
    reveals: (seats.length ? seats.map((s) => s.player) : [viewer, opponent]).flatMap((player) => {
      if (!player?.openingCompanion) {
        return []
      }
      const who = player.isViewer && !spectator ? 'You' : (labels?.get(player.seatId) ?? rival)
      return [`${who} revealed ${player.openingCompanion}.`]
    }),
    opening: prompt?.kind === 'mulligan' ? prompt : null,
    // A watched game shows no near hand, only its count.
    ownHandCount: viewerName ? viewer.handCount : board.hand.length,
    enemyHandCount: opponent?.handCount ?? 0,
    ownLibraryCount: viewer.libraryCount,
    enemyLibraryCount: opponent?.libraryCount ?? 0,
    piles: zonePiles(board, spectator, labels),
  }
}

export type Scene = ReturnType<typeof project>
// The permission names the play even when its source remains face down.
// Never promote the permitted spell to a public face in its original zone.
function outsideOffer(action: BoardSnapshot['legalActions'][number]) {
  return {
    cast: actionVerb(action.actionType) === 'Cast',
    name: action.cardName,
    label: action.label,
    cost: action.manaCost || '',
  }
}

// Keep alternatives together, including mana and non-mana abilities on the same permanent.
export function plays(board: BoardSnapshot) {
  const phased = new Set(
    [...board.battlefield, ...board.opponentBattlefield]
      .filter((c) => c.phasedOut)
      .map((c) => c.instanceId),
  )
  return board.legalActions.filter(
    (action) =>
      action.actionType !== ActionType.Pass &&
      action.actionType !== ActionType.None &&
      // FloatMana with no source advertises manual payment. The player's
      // controls are the individual ActivateMana abilities on the sources.
      !(action.actionType === ActionType.FloatMana && !action.instanceId) &&
      !phased.has(action.instanceId),
  )
}

function optionalChoice(prompt: OptionalActionPromptView, source?: Card) {
  const reverse = source?.face.layout === 'battle' && source.face.reverseFace
  if (
    reverse &&
    prompt.message === 'Optional action for ' + reverse.name &&
    !prompt.paymentCost &&
    !prompt.choiceLabels
  ) {
    return {
      title: 'Cast ' + reverse.name + '?',
      detail: source.name + ' was defeated.',
      accept: 'Cast',
      decline: 'Decline',
    }
  }
  return {
    title: prompt.message,
    detail: prompt.instruction || prompt.result,
    accept: prompt.choiceLabels?.accept ?? (prompt.paymentCost ? 'Pay' : 'Accept'),
    decline: prompt.choiceLabels?.decline ?? (prompt.paymentCost ? 'Don’t pay' : 'Decline'),
  }
}
