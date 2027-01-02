import { artworkFrom, type CardArtwork } from '@shared/cards/card-artwork'
import { dungeonRoomLabel } from './gre-candidates'
import { annotationDetail, annotationHasType } from './gre-records'
import { AnnotationType, type AnnotationInfo } from '../generated/gre'
import type { CardMeta, CardView } from './gre-view-types'

export type DungeonView = {
  instanceId: number | null
  grpId: number | null
  name: string | null
  artwork?: CardArtwork
  rulesText: string | null
  room: string | null
  completed: string[]
}

export function dungeonCardIds(annotations: Iterable<AnnotationInfo>): number[] {
  const ids = new Set<number>()
  for (const annotation of annotations) {
    if (!annotationHasType(annotation, AnnotationType.DungeonStatus)) {
      continue
    }
    for (const detail of annotation.details ?? []) {
      if (detail.key !== 'CurrentDungeon' && detail.key !== 'AllDungeonsCompleted') {
        continue
      }
      for (const id of detail.valueInt32 ?? []) {
        if (id > 0) {
          ids.add(id)
        }
      }
    }
  }
  return Array.from(ids)
}

export function dungeonViews(
  annotations: Iterable<AnnotationInfo>,
  cardMeta: ReadonlyMap<number, CardMeta>,
): Map<number, DungeonView> {
  const result = new Map<number, DungeonView>()
  for (const annotation of annotations) {
    if (!annotationHasType(annotation, AnnotationType.DungeonStatus)) {
      continue
    }
    const seat = annotation.affectorId ?? 0
    if (seat <= 0) {
      continue
    }
    const value = (key: string) => annotationDetail(annotation, key)?.valueInt32?.[0] ?? 0
    const dungeonId = value('CurrentDungeon')
    const roomId = value('CurrentRoom')
    const completedIds = (
      annotationDetail(annotation, 'AllDungeonsCompleted')?.valueInt32 ?? []
    ).filter((id) => id > 0)
    result.set(seat, {
      instanceId: value('CurrentDungeonZCID') || null,
      grpId: dungeonId || null,
      name: dungeonId > 0 ? (cardMeta.get(dungeonId)?.name ?? `Dungeon ${dungeonId}`) : null,
      artwork: dungeonId > 0 ? artworkFrom(cardMeta.get(dungeonId)) : undefined,
      rulesText: dungeonId > 0 ? (cardMeta.get(dungeonId)?.rulesText ?? null) : null,
      room: roomId > 0 ? (dungeonRoomLabel(roomId, cardMeta) ?? `Room ${roomId}`) : null,
      completed: completedIds.map((id) => cardMeta.get(id)?.name ?? `Dungeon ${id}`),
    })
  }
  return result
}

export function dungeonCardView(dungeon: DungeonView | null, seatId: number): CardView | null {
  if (!dungeon?.name) {
    return null
  }
  return {
    instanceId: dungeon.instanceId ?? 0,
    grpId: dungeon.grpId ?? 0,
    name: dungeon.name,
    typeLine: 'Dungeon',
    manaCost: '',
    powerToughness: '',
    artwork: dungeon.artwork,
    rulesText: dungeon.rulesText ?? '',
    controllerSeatId: seatId,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
  }
}
