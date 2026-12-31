/**
 * Board projection — the read-model derived from shown/current GameStates and cardMeta.
 * Pure and side-effect-free so GreStore can memoize it: every getter it used
 * to expose (hand, battlefield, players, legalActions, ...) recomputed
 * independently on every access, re-deriving `playerViews`/`cardsInZone`
 * many times per publish. Compute once per projection input here.
 */
import { ongoingRelationships } from './ongoing-relationships'
import { viewerAnnotations } from './game-events'
import type { GameState } from './gre-accumulator'
import type { BoardArrow } from './arrow-view'
import { cardView, cardViewForAction } from './gre-card-view'
import { companionOffer } from './gre-labels'
import { deriveLegalActions, freeCastOfferKeys, passAction } from './gre-legal-actions'
import {
  abilityCard,
  singleCastPrice,
  type CardMeta,
  type CardView,
  type LegalAction,
  type PlayerView,
} from './gre-view-types'
import {
  battlefieldSeat,
  cardsInZone,
  commandZoneCards,
  commanderTaxes,
  hasCommanderRows,
  objectVisibleToViewer,
  playerViews,
  preparedCopies,
  stackEntryCount,
  visibleLibraryTop,
  visibleHandCards,
} from './gre-zone-queries'
import { ActionType, GameObjectType, Visibility, ZoneType, type Action } from '../generated/gre'
import {
  objectName,
  objectZoneType,
  presentationGrpId,
  presentationObject,
  sourceName,
} from './gre-tables'
import { withAttackTargets } from './combat-view'
import { permanentState } from './permanent-state'
import { targetSpecAbilityIds, targetSpecArrows } from './target-spec'
import { pendingEffects, type PendingEffect } from './pending-effects'
import { MONARCH_SOURCE } from './emblem-projection'
import { DESIGNATION_TYPE_MONARCH } from './gre-constants'
import { emptyPlayer } from './gre-view'
import { dungeonCardView, dungeonViews, type DungeonView } from './dungeon-view'
import { designatedCommanders, publicCompanion, seatMarkers } from './seat-state'

export type SeatBoard = {
  player: PlayerView
  libraryTop: CardView | null
  emblems: CardView[]
  dungeon: DungeonView | null
  dungeonCard: CardView | null
  commanderPortrait?: string
  commanderNames: string[]
  battlefield: CardView[]
  commanders: CardView[]
  hand: CardView[]
  graveyard: CardView[]
  exile: CardView[]
}

export type BoardProjection = {
  seatBoards?: SeatBoard[]
  hand: CardView[]
  /** Your authoritative command-zone cards, regardless of cast legality. */
  commandZone: CardView[]
  /** The opponent's commanders in the command zone. */
  opponentCommandZone: CardView[]
  /** A seat has a Commander designation, so the board keeps room for commander tiles all game. */
  commanderGame: boolean
  emblems: CardView[]
  opponentEmblems: CardView[]
  pendingEffects: PendingEffect[]
  dungeon: DungeonView | null
  dungeonCard: CardView | null
  opponentDungeon: DungeonView | null
  opponentDungeonCard: CardView | null
  battlefield: CardView[]
  graveyard: CardView[]
  exile: CardView[]
  sideboard: CardView[]
  libraryTop: CardView | null
  /** The opponent's library top, only while an effect reveals it to the viewer. */
  opponentLibraryTop: CardView | null
  stack: CardView[]
  /**
   * Every card object the viewer may see, in any zone, so a prompt that lists a library, revealed or
   * opponent card can still show it. Zone lists above carry the board's own decoration.
   */
  inspectableCards: CardView[]
  stackCount: number
  targetArrows: BoardArrow[]
  legalActions: LegalAction[]
  nonHandActionCards: Array<{ action: LegalAction; card: CardView }>
  /** The viewer's prepared spells in exile, castable now or not. */
  preparedSpells: CardView[]
  /** The viewer’s revealed companion while it remains in the sideboard. */
  companion?: CardView
  /** Cards a permanent holds in exile that the viewer may play, a pending submit included. */
  playableHeldCards: CardView[]
  players: PlayerView[]
  viewer: PlayerView
  opponent: PlayerView | null
  opponentSeatId: number
  opponentHand: CardView[]
  opponentBattlefield: CardView[]
  opponentGraveyard: CardView[]
  opponentExile: CardView[]
  canPass: boolean
  /** Keys of the casts offered for free while an effect resolves; passing declines them. */
  freeCastOffers: string[]
}

// Pending actions can still supply a display price. Only deriveLegalActions
// decides which actions the player may actually submit.
function displayPrices(
  current: GameState,
  inFlight: boolean,
  cardMeta: Map<number, CardMeta>,
): (card: CardView) => CardView {
  if (current.pendingActionsGameStateId !== current.gameStateId) {
    return (card) => card
  }
  const active = deriveLegalActions(current.actions, current.tables, cardMeta)
  const inactive = deriveLegalActions(current.inactiveActions ?? [], current.tables, cardMeta)
  return (card) => {
    const forCard = (action: LegalAction) => action.instanceId === card.instanceId
    const offered = active.filter(forCard)
    // An open offer carries its own price until it is submitted.
    const offers = offered.length ? (inFlight ? offered : []) : inactive.filter(forCard)
    const cost = singleCastPrice(card, offers)
    return cost ? { ...card, inactiveCastCost: cost } : card
  }
}

/** Drawn cards use `state`; legal-action identity uses `current`.
 *  `actionsInFlight`: while a submit is pending, every actions-derived view
 *  (legal actions, pass availability, per-card playable flags) reads as if
 *  the server had sent zero actions — matching the old "clear this.actions on
 *  submit" behaviour, without destroying the accumulator's own action list.
 *  `commanderDamage` is a game-long total, not part of a state a resync restates: the board passes
 *  `state.commanderDamage`, and a comparison of two states leaves it out. */
export function buildBoardProjection(
  state: GameState,
  cardMeta: Map<number, CardMeta>,
  actionsInFlight: boolean,
  current: GameState = state,
  commanderDamage: GameState['commanderDamage'] = [],
  inspection: GameState = current,
): BoardProjection {
  const { tables, turn, viewerSeatId } = state
  // An earlier board cannot retain access to a card that has since
  // become private. Newly revealed cards wait for their own step.
  function revealedHand(seat: number) {
    const shown = visibleHandCards(
      current.tables,
      seat,
      viewerSeatId,
      cardMeta,
      current.persistentAnnotations.values(),
    )
    if (current === inspection || !shown.length) {
      return shown
    }
    const allowed = visibleHandCards(
      inspection.tables,
      seat,
      viewerSeatId,
      cardMeta,
      inspection.persistentAnnotations.values(),
    )
    return shown.filter((card) =>
      allowed.some((other) => other.instanceId === card.instanceId && other.grpId === card.grpId),
    )
  }
  const actions: Action[] = actionsInFlight ? [] : current.actions
  function libraryTop(seat: number) {
    const shown = visibleLibraryTop(tables, seat, viewerSeatId, actions, cardMeta)
    if (!shown || seat === viewerSeatId || state === inspection) {
      return shown
    }
    // Keep the displayed top only if it is still the inspectable top now.
    const allowed = visibleLibraryTop(inspection.tables, seat, viewerSeatId, [], cardMeta)
    return allowed?.instanceId === shown.instanceId && allowed.grpId === shown.grpId ? shown : null
  }

  const visibleRows = viewerAnnotations(state, [...state.persistentAnnotations.values()])
  const currentRows =
    current === state
      ? visibleRows
      : viewerAnnotations(current, [...current.persistentAnnotations.values()])
  const markers = seatMarkers(
    visibleRows,
    cardMeta,
    commanderDamage,
    [...tables.players.keys()],
    tables.players,
  )
  const displayedPlayers = playerViews(tables, viewerSeatId, turn, cardMeta, visibleRows)
  const emblemsBySeat = new Map(
    displayedPlayers.map(({ seatId }) => [seatId, shownEmblems(tables, seatId, cardMeta)]),
  )
  const players = displayedPlayers.map((player) => ({
    ...player,
    openingCompanion:
      turn.turnNumber === 0
        ? (cardMeta.get(publicCompanion(tables, player.seatId)?.grpId ?? 0)?.name ?? undefined)
        : undefined,
    markers: (markers.get(player.seatId) ?? []).filter(
      (marker) =>
        marker.key !== `designation:${DESIGNATION_TYPE_MONARCH}` ||
        !emblemsBySeat
          .get(player.seatId)
          ?.some(
            (card) => tables.objects.get(card.instanceId)?.objectSourceGrpId === MONARCH_SOURCE,
          ),
    ),
  }))
  const viewer = players.find((player) => player.isViewer) ?? emptyPlayer(viewerSeatId)
  const opponent = players.find((player) => !player.isViewer) ?? null
  const opponentSeatId = opponent?.seatId ?? 0
  const dungeons = dungeonViews(visibleRows, cardMeta)
  const dungeon = dungeons.get(viewerSeatId) ?? null
  const opponentDungeon = dungeons.get(opponentSeatId) ?? null
  const offered = deriveLegalActions(current.actions, current.tables, cardMeta, currentRows)
  const legalActions = actionsInFlight ? [] : offered
  const withPrice = displayPrices(current, actionsInFlight, cardMeta)
  const commandZone = commandZoneCards(
    current.tables,
    viewerSeatId,
    actions,
    cardMeta,
    currentRows,
  ).map(withPrice)
  const hand = cardsInZone(tables, ZoneType.Hand, viewerSeatId, actions, cardMeta).map(withPrice)
  const nonHandActionCards = legalActions.flatMap((action) => {
    if (
      !(action.zoneType === ZoneType.Sideboard && companionOffer(action)) &&
      action.zoneType !== ZoneType.Graveyard &&
      action.zoneType !== ZoneType.Exile &&
      action.zoneType !== ZoneType.Library &&
      action.zoneType !== ZoneType.Command &&
      !(
        action.zoneType === ZoneType.Hand &&
        inOtherPlayersHand(action.instanceId, current.tables, viewerSeatId)
      )
    ) {
      return []
    }
    const card = cardViewForAction(action, current.tables, cardMeta)
    return card ? [{ action, card }] : []
  })

  const { withRelationships, withPermanentLinks, isHeld } = ongoingRelationships(
    state,
    current,
    cardMeta,
    visibleRows,
    currentRows,
    inspection,
  )
  // The creature's controller may cast the copy, whoever the copy belongs to.
  const preparedSpells = [...preparedCopies(currentRows)].flatMap(([sourceId, copyId]) => {
    const { objects } = current.tables
    const source = objects.get(sourceId)
    if (
      !source ||
      objectZoneType(sourceId, current.tables) !== ZoneType.Battlefield ||
      battlefieldSeat(source) !== viewerSeatId ||
      objectZoneType(copyId, current.tables) !== ZoneType.Exile
    ) {
      return []
    }
    const card = cardView(objects.get(copyId), actions, cardMeta, undefined, ZoneType.Exile)
    return card ? [withPrice(withRelationships(card))] : []
  })
  const stack = cardsInZone(tables, ZoneType.Stack, 0, actions, cardMeta, viewerSeatId)
  const stackTargets = stack.some((card) => card.abilityModes?.length)
    ? targetSpecAbilityIds(visibleRows)
    : new Map<number, Set<number>>()
  const shownSource = (id: number) => {
    const source = tables.objects.get(id)
    return source?.grpId && !source.isFacedown && objectVisibleToViewer(source, viewerSeatId)
      ? presentationObject(source, tables)
      : undefined
  }
  const grantSource = (id: number) => {
    const source = shownSource(id)
    const emblem = source?.type === GameObjectType.Emblem
    return {
      name: sourceName(source, cardMeta),
      meta: cardMeta.get((emblem ? source.objectSourceGrpId : source?.grpId) ?? 0),
    }
  }
  const publicSource = (id: number) => {
    const source = shownSource(id)
    if (!source) {
      return
    }
    const zone = objectZoneType(id, tables)
    if (zone !== ZoneType.Battlefield && zone !== ZoneType.Stack && zone !== ZoneType.Graveyard) {
      return
    }
    const meta = cardMeta.get(source.grpId ?? 0)
    const name = objectName(source, cardMeta)
    if (!meta || !name) {
      return
    }
    return {
      instanceId: id,
      name,
      imageUrl: meta.imageUrl ?? undefined,
      text: zone === ZoneType.Graveyard ? (meta.rulesText ?? undefined) : undefined,
    }
  }
  const restrictions = new Map<number, NonNullable<CardView['activationRestrictions']>>()
  if (
    !actionsInFlight &&
    current.pendingActionsGameStateId === state.gameStateId &&
    current.gameStateId === state.gameStateId
  ) {
    for (const action of current.inactiveActions ?? []) {
      if (
        !action.instanceId ||
        !action.disqualifyingSourceId ||
        (action.actionType !== ActionType.Activate && action.actionType !== ActionType.ActivateMana)
      ) {
        continue
      }
      const source = publicSource(action.disqualifyingSourceId)
      if (!source) {
        continue
      }
      const causes = restrictions.get(action.instanceId) ?? []
      const abilityGrpId = action.abilityGrpId
      const meta = cardMeta.get(presentationGrpId(tables.objects.get(action.instanceId), tables))
      const effect = abilityGrpId ? meta?.abilities?.[abilityGrpId]?.text : undefined
      causes.push({ source, abilityGrpId, effect })
      restrictions.set(action.instanceId, causes)
    }
  }
  const decorate = permanentState(
    visibleRows,
    cardMeta,
    tables.objects,
    publicSource,
    restrictions,
    grantSource,
    (row, abilityGrpId) => {
      const id = row.affectorId ?? 0
      const successor = state.idChain.forward.get(id)
      const zone = objectZoneType(id, tables)
      // A resolving spell can keep its old stack identity. The direct
      // graveyard arrival is usable only while it is still public.
      const visibleId =
        (!zone || zone === ZoneType.Limbo) &&
        successor &&
        objectZoneType(successor, tables) === ZoneType.Graveyard &&
        objectZoneType(successor, inspection.tables) === ZoneType.Graveyard
          ? successor
          : id
      const object = tables.objects.get(visibleId)
      const inspected = inspection.tables.objects.get(visibleId)
      const isPublic = (candidate: typeof object) =>
        candidate?.visibility === Visibility.Public && !candidate.isFacedown
      if (
        !id ||
        (object && !isPublic(object)) ||
        (inspected && !isPublic(inspected)) ||
        (visibleId !== id && !inspected)
      ) {
        return
      }
      const source = publicSource(visibleId)
      if (!source) {
        return
      }
      const meta = cardMeta.get(shownSource(visibleId)?.grpId ?? 0)
      return {
        ...source,
        text: abilityGrpId
          ? abilityCard(abilityGrpId, meta, cardMeta)?.abilities?.[abilityGrpId]?.text.trim()
          : source.text,
      }
    },
  )
  const seatIds = [viewerSeatId, ...players.filter((p) => !p.isViewer).map((p) => p.seatId)]
  const commanderIds = commanderTaxes(visibleRows, tables)
  const exiles = new Map(
    seatIds.map((seatId) => [
      seatId,
      cardsInZone(tables, ZoneType.Exile, seatId, actions, cardMeta, viewerSeatId).map(
        withRelationships,
      ),
    ]),
  )
  // A held card offered for play is beside the hand, not under its permanent. It stays
  // there while a submit withholds the actions.
  const beside = new Set(
    offered.filter((a) => a.zoneType === ZoneType.Exile).map((a) => a.instanceId),
  )
  const exiled = [...exiles.values()].flat()
  const playableHeldCards = exiled
    .filter((card) => beside.has(card.instanceId) && isHeld(card))
    .map(withPrice)
  const linked = withPermanentLinks(exiled.filter((card) => !beside.has(card.instanceId)))
  const fields = withAttackTargets(
    seatIds.map((seatId) =>
      cardsInZone(tables, ZoneType.Battlefield, seatId, actions, cardMeta, viewerSeatId).map(
        (card) =>
          linked(
            commanderIds.has(card.instanceId) && !card.faceDown
              ? { ...decorate(card), commander: true }
              : decorate(card),
          ),
      ),
    ),
  )
  const [battlefield = [], opponentBattlefield = []] = fields
  const commanders = players.length > 2 ? designatedCommanders(visibleRows, seatIds) : []
  const seatBoards =
    players.length > 2
      ? players.map((player) => {
          const id = player.seatId
          const leaders = commanders
            .filter((c) => c.commanderSeatId === id)
            .map((c) => cardMeta.get(c.grpId))
          return {
            player,
            libraryTop: libraryTop(id),
            emblems: emblemsBySeat.get(id) ?? [],
            dungeon: dungeons.get(id) ?? null,
            dungeonCard: dungeonCardView(dungeons.get(id) ?? null, id),
            commanderNames: leaders.flatMap((c) => c?.name ?? []),
            commanderPortrait: leaders.find((c) => c?.imageUrl)?.imageUrl ?? undefined,
            battlefield: fields[seatIds.indexOf(id)] ?? [],
            commanders: commandZoneCards(
              current.tables,
              id,
              player.isViewer ? actions : [],
              cardMeta,
              currentRows,
            ),
            hand: player.isViewer ? hand : revealedHand(id),
            graveyard: cardsInZone(tables, ZoneType.Graveyard, id, actions, cardMeta, viewerSeatId),
            exile: exiles.get(id) ?? [],
          }
        })
      : undefined

  return {
    ...(seatBoards && { seatBoards }),
    hand,
    commandZone,
    opponentCommandZone:
      opponentSeatId > 0
        ? commandZoneCards(current.tables, opponentSeatId, [], cardMeta, currentRows)
        : [],
    commanderGame: hasCommanderRows(currentRows),
    pendingEffects: pendingEffects(tables, fields, cardMeta),
    emblems: emblemsBySeat.get(viewerSeatId) ?? [],
    opponentEmblems: emblemsBySeat.get(opponentSeatId) ?? [],
    dungeon,
    dungeonCard: dungeonCardView(dungeon, viewerSeatId),
    opponentDungeon,
    opponentDungeonCard: dungeonCardView(opponentDungeon, opponentSeatId),
    battlefield,
    graveyard: cardsInZone(
      tables,
      ZoneType.Graveyard,
      viewerSeatId,
      actions,
      cardMeta,
      viewerSeatId,
    ),
    exile: exiles.get(viewerSeatId) ?? [],
    sideboard: cardsInZone(tables, ZoneType.Sideboard, viewerSeatId, actions, cardMeta),
    libraryTop: libraryTop(viewerSeatId),
    opponentLibraryTop: opponentSeatId > 0 ? libraryTop(opponentSeatId) : null,
    stack: stack.map((card) => {
      const view = withRelationships(card)
      const targets = stackTargets.get(card.instanceId)
      const modes = card.abilityModes?.filter((mode) => targets?.has(mode.grpId))
      return modes?.length ? { ...view, targetedModeGrpIds: modes.map((mode) => mode.grpId) } : view
    }),
    inspectableCards: inspectableCards(tables, viewerSeatId, cardMeta),
    stackCount: stackEntryCount(current.tables),
    targetArrows: targetSpecArrows(visibleRows, tables, viewerSeatId, opponentSeatId),
    legalActions,
    nonHandActionCards,
    companion:
      cardView(
        publicCompanion(current.tables, viewerSeatId, currentRows),
        actions,
        cardMeta,
        undefined,
        ZoneType.Sideboard,
      ) ?? undefined,
    preparedSpells,
    playableHeldCards,
    players,
    viewer,
    opponent,
    opponentSeatId,
    opponentHand: opponentSeatId > 0 ? revealedHand(opponentSeatId) : [],
    opponentBattlefield,
    opponentGraveyard:
      opponentSeatId > 0
        ? cardsInZone(tables, ZoneType.Graveyard, opponentSeatId, actions, cardMeta, viewerSeatId)
        : [],
    opponentExile: exiles.get(opponentSeatId) ?? [],
    canPass: passAction(actions) != null,
    freeCastOffers: freeCastOfferKeys(legalActions, current.actionsPromptId),
  }
}

function inspectableCards(
  tables: GameState['tables'],
  viewerSeatId: number,
  cardMeta: Map<number, CardMeta>,
): CardView[] {
  // Only objects a zone lists: the accumulator can still hold objects that left every zone. Sorted
  // by id for a stable order. Hidden-zone visibility can still differ from a full-state resync, so
  // browser recovery leaves this list out of its board comparison.
  return [...tables.zones.values()]
    .flatMap((zone) => zone.objectInstanceIds.map((instanceId) => ({ instanceId, zone })))
    .sort((a, b) => a.instanceId - b.instanceId)
    .flatMap(({ instanceId, zone }, index, listed) => {
      const object = tables.objects.get(instanceId)
      if (
        !object ||
        listed[index - 1]?.instanceId === instanceId ||
        object.type === GameObjectType.Ability ||
        !objectVisibleToViewer(object, viewerSeatId)
      ) {
        return []
      }
      const view = cardView(presentationObject(object, tables), [], cardMeta, undefined, zone.type)
      return view ? [view] : []
    })
}

/** A controlled player's hand card offered to the viewer while they make that player's decisions. */
function inOtherPlayersHand(
  instanceId: number,
  tables: GameState['tables'],
  viewerSeatId: number,
): boolean {
  for (const zone of tables.zones.values()) {
    if (zone.type === ZoneType.Hand && zone.objectInstanceIds.includes(instanceId)) {
      return zone.ownerSeatId !== viewerSeatId
    }
  }
  return false
}

/** Public emblems stay with their current holder, independently of their creators. */
function shownEmblems(
  tables: GameState['tables'],
  seatId: number,
  cardMeta: Map<number, CardMeta>,
): CardView[] {
  return cardsInZone(tables, ZoneType.Command, seatId, [], cardMeta).filter(
    (card) => card.objectType === GameObjectType.Emblem,
  )
}
