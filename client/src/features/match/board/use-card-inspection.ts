import { useEffect, useRef, useState } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { CardView } from '@engine/state/gre-view-types'
import { currentHoveredCard, currentZoneViewer, type ZoneViewerState } from './types'

/** Keep live and replay inspection on the same visible card across frame changes. */
export function useCardInspection(board: BoardSnapshot) {
  const [zoneViewer, setZoneViewer] = useState<ZoneViewerState>(null)
  const [hoveredCard, setHoveredCard] = useState<CardView | null>(null)
  const priorTrackedIds = useRef<Set<number>>(new Set())
  const visibleZoneViewer = currentZoneViewer(zoneViewer, board)
  const visibleHoveredCard = zoneViewer
    ? (visibleZoneViewer?.cards.find((card) => card.instanceId === hoveredCard?.instanceId) ?? null)
    : currentHoveredCard(hoveredCard, priorTrackedIds.current, board)
  useEffect(() => {
    if (hoveredCard !== visibleHoveredCard) {
      setHoveredCard(visibleHoveredCard)
    }
    if (zoneViewer && !visibleZoneViewer) {
      setZoneViewer(null)
    }
    priorTrackedIds.current = new Set(
      [
        ...board.opponentHand,
        ...board.battlefield,
        ...board.opponentBattlefield,
        ...(board.emblems ?? []),
        ...(board.opponentEmblems ?? []),
      ].map((card) => card.instanceId),
    )
  }, [
    board.battlefield,
    board.emblems,
    board.opponentEmblems,
    board.opponentBattlefield,
    board.opponentHand,
    hoveredCard,
    visibleHoveredCard,
    visibleZoneViewer,
    zoneViewer,
  ])
  return { zoneViewer, setZoneViewer, visibleZoneViewer, visibleHoveredCard, setHoveredCard }
}
