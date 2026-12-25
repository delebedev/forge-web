import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { type CardView, type LegalAction } from '@engine/state/gre-view-types'
import { ZoneType } from '@engine/generated/gre'
export type NonHandActionEntry = {
  card: CardView
  zone: 'Graveyard' | 'Exile' | 'Command zone' | 'Library top' | 'Opponent hand'
  zoneType: number
  actions: LegalAction[]
}

function entryKey(entry: NonHandActionEntry): string {
  return `${entry.zoneType}:${entry.card.instanceId}`
}

type NonHandActionBoard = Pick<BoardSnapshot, 'nonHandActionCards'> & {
  commandZone?: CardView[]
  preparedSpells?: CardView[]
}

function zoneLabel(zoneType: number): NonHandActionEntry['zone'] | null {
  return zoneType === ZoneType.Graveyard
    ? 'Graveyard'
    : zoneType === ZoneType.Exile
      ? 'Exile'
      : zoneType === ZoneType.Command
        ? 'Command zone'
        : zoneType === ZoneType.Library
          ? 'Library top'
          : zoneType === ZoneType.Hand
            ? 'Opponent hand'
            : null
}

/**
 * The exiled cards to draw under a permanent. One offered from exile is already
 * beside the hand: one object, one button.
 */
export function heldUnder(board: NonHandActionBoard): (host: CardView) => CardView[] {
  const offered = new Set(nonHandActionEntries(board).map((entry) => entry.card.instanceId))
  return (host) => (host.exiledCards ?? []).filter((card) => !offered.has(card.instanceId))
}

export function nonHandActionEntries(board: NonHandActionBoard): NonHandActionEntry[] {
  const entries = new Map<string, NonHandActionEntry>()
  // These stay in view while no action is offered, such as during another spell.
  const standing = [
    ...(board.commandZone ?? []).map((card) => ({ card, zoneType: ZoneType.Command })),
    ...(board.preparedSpells ?? []).map((card) => ({ card, zoneType: ZoneType.Exile })),
  ]
  for (const { card, zoneType } of standing) {
    const entry = { card, zone: zoneLabel(zoneType)!, zoneType, actions: [] }
    entries.set(entryKey(entry), entry)
  }

  for (const { action, card } of board.nonHandActionCards) {
    const zone = zoneLabel(action.zoneType)
    if (!zone) {
      continue
    }
    const key = entryKey({ card, zone, zoneType: action.zoneType, actions: [] })
    const entry = entries.get(key)
    if (entry) {
      entry.actions.push(action)
    } else {
      entries.set(key, { card, zone, zoneType: action.zoneType, actions: [action] })
    }
  }
  return [...entries.values()]
}
