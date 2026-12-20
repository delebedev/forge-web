/**
 * Shared board overlay state.
 */

import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { CardView } from '@engine/state/gre-view-types'

export type ZoneViewerSource =
  | 'graveyard'
  | 'opponentGraveyard'
  | 'exile'
  | 'opponentExile'
  | 'libraryTop'
  | 'opponentLibraryTop'
  | 'opponentHand'

type LibraryTopSource = 'libraryTop' | 'opponentLibraryTop'

function isLibraryTopSource(source: ZoneViewerSource): source is LibraryTopSource {
  return source === 'libraryTop' || source === 'opponentLibraryTop'
}

export type ZoneViewerState = {
  title: string
  source: ZoneViewerSource
  matchId: string
  libraryInstanceId?: number
} | null

export function currentZoneViewer(
  zone: ZoneViewerState,
  board: Pick<BoardSnapshot, ZoneViewerSource | 'currentMatchId'>,
): { title: string; cards: CardView[] } | null {
  if (!zone || zone.matchId !== board.currentMatchId) {
    return null
  }
  if (isLibraryTopSource(zone.source)) {
    const top = board[zone.source]
    return top ? { title: zone.title, cards: [top] } : null
  }
  const cards = board[zone.source]
  return zone.source === 'opponentHand' && !cards.length ? null : { title: zone.title, cards }
}

/** The library top a zone viewer source shows, or undefined for other zones. */
export function zoneLibraryTop(
  source: ZoneViewerSource,
  board: Pick<BoardSnapshot, LibraryTopSource>,
): CardView | null | undefined {
  return isLibraryTopSource(source) ? board[source] : undefined
}

export function libraryViewerIdentityChanged(
  zone: ZoneViewerState,
  board: Pick<BoardSnapshot, LibraryTopSource>,
): boolean {
  return (
    zone != null &&
    isLibraryTopSource(zone.source) &&
    zone.libraryInstanceId !== board[zone.source]?.instanceId
  )
}

/** Refresh inspection across permanent updates and known-hand changes, even without a new hover. */
export function currentHoveredCard(
  hovered: CardView | null,
  priorTrackedIds: ReadonlySet<number>,
  board: Pick<
    BoardSnapshot,
    | 'opponentHand'
    | 'hand'
    | 'battlefield'
    | 'opponentBattlefield'
    | 'graveyard'
    | 'opponentGraveyard'
    | 'exile'
    | 'opponentExile'
    | 'stack'
    | 'commandZone'
    | 'emblems'
    | 'opponentEmblems'
    | 'libraryTop'
    | 'opponentLibraryTop'
  >,
): CardView | null {
  if (!hovered || !priorTrackedIds.has(hovered.instanceId)) {
    return hovered
  }
  const visibleCards = [
    ...board.opponentHand,
    ...board.hand,
    ...board.battlefield,
    ...board.opponentBattlefield,
    ...board.graveyard,
    ...board.opponentGraveyard,
    ...board.exile,
    ...board.opponentExile,
    ...board.stack.flatMap((card) => (card.sourceCard ? [card, card.sourceCard] : [card])),
    ...(board.commandZone ?? []),
    ...(board.emblems ?? []),
    ...(board.opponentEmblems ?? []),
    ...(board.libraryTop ? [board.libraryTop] : []),
    ...(board.opponentLibraryTop ? [board.opponentLibraryTop] : []),
  ]
  return visibleCards.find((card) => card.instanceId === hovered.instanceId) ?? null
}
