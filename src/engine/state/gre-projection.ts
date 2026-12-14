/**
 * Board projection — the read-model derived from shown/current GameStates and cardMeta.
 * Pure and side-effect-free so GreStore can memoize it: every getter it used
 * to expose (hand, battlefield, players, legalActions, ...) recomputed
 * independently on every access, re-deriving `playerViews`/`cardsInZone`
 * many times per publish. Compute once per projection input here.
 */
import { ongoingRelationships } from './ongoing-relationships'
import type { GameState } from './gre-accumulator'
import type { BoardArrow } from './arrow-view'
import { cardView, cardViewForAction } from './gre-card-view'
import { deriveLegalActions, passAction } from './gre-legal-actions'
import type { CardMeta, CardView, LegalAction, PlayerView } from './gre-view-types'
import {
  cardsInZone,
  commandZoneCards,
  hasCommanderRows,
  objectVisibleToViewer,
  playerViews,
  stackEntryCount,
  visibleLibraryTop,
  visibleHandCards,
} from './gre-zone-queries'
import { GameObjectType, ZoneType, type Action } from '../generated/gre'
import { counterTotals, permanentState } from './permanent-state'
import { targetSpecAbilityIds, targetSpecArrows } from './target-spec'
import { emptyPlayer } from './gre-view'
import { dungeonCardView, dungeonViews, type DungeonView } from './dungeon-view'
import { seatDesignations } from './seat-designations'

export type BoardProjection = {
  hand: CardView[]
  /** Your authoritative command-zone cards, regardless of cast legality. */
  commandZone: CardView[]
  /** The opponent's commanders in the command zone. */
  opponentCommandZone: CardView[]
  /** A seat has a Commander designation, so the board keeps room for commander tiles all game. */
  commanderGame: boolean
  emblems: CardView[]
  opponentEmblems: CardView[]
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
  players: PlayerView[]
  viewer: PlayerView
  opponent: PlayerView | null
  opponentSeatId: number
  opponentHand: CardView[]
  opponentBattlefield: CardView[]
  opponentGraveyard: CardView[]
  opponentExile: CardView[]
  canPass: boolean
}

/** Drawn cards use `state`; legal-action identity uses `current`.
 *  `actionsInFlight`: while a submit is pending, every actions-derived view
 *  (legal actions, pass availability, per-card playable flags) reads as if
 *  the server had sent zero actions — matching the old "clear this.actions on
 *  submit" behaviour, without destroying the accumulator's own action list. */
export function buildBoardProjection(
  state: GameState,
  cardMeta: Map<number, CardMeta>,
  actionsInFlight: boolean,
  current: GameState = state,
): BoardProjection {
  const { tables, turn, viewerSeatId } = state
  const actions: Action[] = actionsInFlight ? [] : current.actions

  const counters = counterTotals(state.persistentAnnotations.values())
  const designations = seatDesignations(state.persistentAnnotations.values())
  const players = playerViews(
    tables,
    viewerSeatId,
    turn,
    cardMeta,
    state.persistentAnnotations.values(),
  ).map((player) => ({
    ...player,
    counters: counters.get(player.seatId) ?? [],
    designations: designations.get(player.seatId) ?? [],
  }))
  const viewer = players.find((player) => player.isViewer) ?? emptyPlayer(viewerSeatId)
  const opponent = players.find((player) => !player.isViewer) ?? null
  const opponentSeatId = opponent?.seatId ?? 0
  const dungeons = dungeonViews(state.persistentAnnotations.values(), cardMeta)
  const dungeon = dungeons.get(viewerSeatId) ?? null
  const opponentDungeon = dungeons.get(opponentSeatId) ?? null
  const legalActions = deriveLegalActions(actions, current.tables, cardMeta)
  const commandZone = commandZoneCards(
    current.tables,
    viewerSeatId,
    actions,
    cardMeta,
    current.persistentAnnotations.values(),
  )
  const nonHandActionCards = legalActions.flatMap((action) => {
    if (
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

  const withRelationships = ongoingRelationships(state, current, cardMeta)
  const stack = cardsInZone(tables, ZoneType.Stack, 0, actions, cardMeta, viewerSeatId)
  const stackTargets = stack.some((card) => card.abilityModes?.length)
    ? targetSpecAbilityIds(state.persistentAnnotations.values())
    : new Map<number, Set<number>>()
  const decorate = permanentState(state.persistentAnnotations.values(), cardMeta, tables.objects)

  return {
    hand: cardsInZone(tables, ZoneType.Hand, viewerSeatId, actions, cardMeta),
    commandZone,
    opponentCommandZone:
      opponentSeatId > 0
        ? commandZoneCards(
            current.tables,
            opponentSeatId,
            [],
            cardMeta,
            current.persistentAnnotations.values(),
          )
        : [],
    commanderGame: hasCommanderRows(current.persistentAnnotations.values()),
    emblems: cardsInZone(current.tables, ZoneType.Command, viewerSeatId, [], cardMeta).filter(
      (card) => card.objectType === GameObjectType.Emblem,
    ),
    opponentEmblems:
      opponentSeatId > 0
        ? cardsInZone(current.tables, ZoneType.Command, opponentSeatId, [], cardMeta).filter(
            (card) => card.objectType === GameObjectType.Emblem,
          )
        : [],
    dungeon,
    dungeonCard: dungeonCardView(dungeon, viewerSeatId),
    opponentDungeon,
    opponentDungeonCard: dungeonCardView(opponentDungeon, opponentSeatId),
    battlefield: cardsInZone(
      tables,
      ZoneType.Battlefield,
      viewerSeatId,
      actions,
      cardMeta,
      viewerSeatId,
    ).map(decorate),
    graveyard: cardsInZone(
      tables,
      ZoneType.Graveyard,
      viewerSeatId,
      actions,
      cardMeta,
      viewerSeatId,
    ),
    exile: cardsInZone(tables, ZoneType.Exile, viewerSeatId, actions, cardMeta, viewerSeatId).map(
      withRelationships,
    ),
    sideboard: cardsInZone(tables, ZoneType.Sideboard, viewerSeatId, actions, cardMeta),
    libraryTop: visibleLibraryTop(tables, viewerSeatId, viewerSeatId, actions, cardMeta),
    opponentLibraryTop:
      opponentSeatId > 0
        ? visibleLibraryTop(tables, opponentSeatId, viewerSeatId, actions, cardMeta)
        : null,
    stack: stack.map((card) => {
      const view = withRelationships(card)
      const targets = stackTargets.get(card.instanceId)
      const modes = card.abilityModes?.filter((mode) => targets?.has(mode.grpId))
      return modes?.length ? { ...view, targetedModeGrpIds: modes.map((mode) => mode.grpId) } : view
    }),
    inspectableCards: inspectableCards(tables, viewerSeatId, cardMeta),
    stackCount: stackEntryCount(current.tables),
    targetArrows: targetSpecArrows(
      state.persistentAnnotations.values(),
      tables,
      viewerSeatId,
      opponentSeatId,
    ),
    legalActions,
    nonHandActionCards,
    players,
    viewer,
    opponent,
    opponentSeatId,
    opponentHand:
      opponentSeatId > 0
        ? visibleHandCards(current.tables, opponentSeatId, viewerSeatId, cardMeta)
        : [],
    opponentBattlefield:
      opponentSeatId > 0
        ? cardsInZone(
            tables,
            ZoneType.Battlefield,
            opponentSeatId,
            actions,
            cardMeta,
            viewerSeatId,
          ).map(decorate)
        : [],
    opponentGraveyard:
      opponentSeatId > 0
        ? cardsInZone(tables, ZoneType.Graveyard, opponentSeatId, actions, cardMeta, viewerSeatId)
        : [],
    opponentExile:
      opponentSeatId > 0
        ? cardsInZone(tables, ZoneType.Exile, opponentSeatId, actions, cardMeta, viewerSeatId).map(
            withRelationships,
          )
        : [],
    canPass: passAction(actions) != null,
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
      const view = cardView(object, [], cardMeta, undefined, zone.type)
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
