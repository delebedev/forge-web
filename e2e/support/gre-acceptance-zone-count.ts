import type { Page } from '@playwright/test'
import type { greStore as greStoreShape } from '../../client/src/engine/runtime/gre-store'
import { GameObjectType } from '../../client/src/engine/generated/gre'

type VisibleCard = { name: string; count?: number; objectType?: number; faceDown?: boolean }

export function countNamedCards(cards: VisibleCard[], name: string): number | null {
  if (cards.some((card) => card.faceDown || card.name === 'Card')) {
    return null
  }
  const tokenName = name.endsWith(' Token') ? name.slice(0, -' Token'.length) : null
  return cards
    .filter((card) =>
      tokenName == null
        ? card.name === name
        : card.objectType === GameObjectType.Token &&
          (card.name === name || card.name === tokenName),
    )
    .reduce((sum, card) => sum + (card.count ?? 1), 0)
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

  const owner = opponent ? 'opponent' : 'self'
  const scope = `[data-zone="${spec.zone}"][data-owner="${owner}"]`
  if (spec.zone === 'library') {
    const count = await page.locator(scope).getAttribute('data-count', { timeout: 2000 })
    return count === null ? null : Number(count)
  }
  if (spec.zone === 'hand' && opponent) {
    const count = await page
      .locator(scope + '[data-zone-count]')
      .getAttribute('data-zone-count', { timeout: 2_000 })
    return count == null ? null : Number(count)
  }
  // A Siege can face its controller and an Aura can be under a rival's creature.
  const cards = page.locator(
    spec.zone === 'battlefield'
      ? `[data-zone="battlefield"] [data-card][data-controller="${owner}"]:not([data-held-by])`
      : scope + ' [data-card]',
  )
  if (!spec.card && spec.zone !== 'battlefield') {
    return cards.count()
  }
  const rendered = await cards.evaluateAll((elements) =>
    elements.map((element) => ({
      id: Number(element.getAttribute('data-instance-id')),
      name: element.getAttribute('data-card') ?? '',
      count: Number(element.getAttribute('data-pile-count') ?? 1),
    })),
  )
  if (!spec.card) {
    return rendered.reduce((sum, card) => sum + card.count, 0)
  }
  if (spec.zone !== 'battlefield') {
    throw new Error(`Unsupported browser acceptance named count in ${spec.zone}`)
  }
  // The board can display a pile as one tile. Pair the rendered representative
  // with its object type, and count only the copies displayed by that tile.
  const objects = await page.evaluate(async (opponent) => {
    const storePath = '/src/engine/runtime/gre-store.ts'
    const { greStore }: { greStore: typeof greStoreShape } = await import(storePath)
    const board = greStore.snapshot()
    if (board.presentation?.lagging) {
      return null
    }
    return (opponent ? board.opponentBattlefield : board.battlefield).map(
      ({ instanceId, objectType, faceDown }) => ({ instanceId, objectType, faceDown }),
    )
  }, opponent)
  if (!objects) {
    return null
  }
  const visible: VisibleCard[] = []
  for (const tile of rendered) {
    const object = objects.find((item) => item.instanceId === tile.id)
    if (!object) {
      return null
    }
    visible.push({ ...object, name: tile.name, count: tile.count })
  }
  if (objects.length !== rendered.reduce((sum, card) => sum + card.count, 0)) {
    return null
  }
  return countNamedCards(visible, spec.card)
}
