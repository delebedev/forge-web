import type { Page } from '@playwright/test'
import type { greStore as greStoreShape } from '../../src/engine/runtime/gre-store'
import { GameObjectType } from '../../src/engine/generated/gre'

type VisibleCard = { name: string; objectType?: number; faceDown?: boolean }

export function countNamedCards(cards: VisibleCard[], name: string): number | null {
  if (cards.some((card) => card.faceDown || card.name === 'Card')) {
    return null
  }
  const tokenName = name.endsWith(' Token') ? name.slice(0, -' Token'.length) : null
  return cards.filter((card) =>
    tokenName == null
      ? card.name === name
      : card.objectType === GameObjectType.Token && (card.name === name || card.name === tokenName),
  ).length
}

export type ZoneCountSpec = { side: string; zone: string; count: number; card?: string }

export async function zoneCount(page: Page, spec: ZoneCountSpec): Promise<number | null> {
  if (
    (spec?.side !== 'ours' && spec?.side !== 'opponent') ||
    !['battlefield', 'hand', 'library', 'graveyard', 'exile', 'sideboard'].includes(spec.zone) ||
    !Number.isInteger(spec.count) ||
    spec.count < 0 ||
    (spec.card != null && (typeof spec.card !== 'string' || !spec.card.trim()))
  ) {
    throw new Error(`Unsupported browser acceptance zone count: ${JSON.stringify(spec)}`)
  }
  const opponent = spec.side === 'opponent'
  if (
    (spec.zone === 'sideboard' && opponent) ||
    (spec.card != null && (spec.zone === 'library' || (opponent && spec.zone === 'hand')))
  ) {
    throw new Error(`Unsupported browser acceptance zone count: ${JSON.stringify(spec)}`)
  }

  const observed = await page.evaluate(
    async ({ opponent, zone, named }) => {
      const storePath = '/src/engine/runtime/gre-store.ts'
      const { greStore }: { greStore: typeof greStoreShape } = await import(storePath)
      const board = greStore.snapshot()
      if (board.viewerSeatId <= 0 || board.presentation?.lagging || (opponent && !board.opponent)) {
        return null
      }
      if (zone === 'library') {
        return (opponent ? board.opponent : board.viewer)?.libraryCount ?? null
      }
      if (zone === 'hand' && opponent) {
        return board.opponent?.handCount ?? null
      }
      const cards = {
        battlefield: opponent ? board.opponentBattlefield : board.battlefield,
        hand: board.hand,
        graveyard: opponent ? board.opponentGraveyard : board.graveyard,
        exile: opponent ? board.opponentExile : board.exile,
        sideboard: board.sideboard,
      }[zone]
      return named
        ? cards.map(({ name, faceDown, objectType }) => ({ name, faceDown, objectType }))
        : cards.length
    },
    {
      opponent,
      zone: spec.zone as 'battlefield' | 'hand' | 'library' | 'graveyard' | 'exile' | 'sideboard',
      named: spec.card != null,
    },
  )
  return Array.isArray(observed) ? countNamedCards(observed, spec.card!) : observed
}
