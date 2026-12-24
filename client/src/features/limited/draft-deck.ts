import type { DraftCard } from '@shared/api/contracts'
import { BASIC_LAND_NAMES, emptyLandCounts, type LandName } from '@shared/cards/deck-builder'

// Names may repeat. Consume one physical pick per nonbasic, preserving the rest for the sideboard.
export function deckSelection(pool: DraftCard[], names: string[]) {
  const lands = emptyLandCounts()
  const indices = new Set<number>()
  for (const name of names) {
    if (BASIC_LAND_NAMES.has(name)) {
      lands[name as LandName]++
      continue
    }
    const index = pool.findIndex((card, i) => card.name === name && !indices.has(i))
    if (index === -1) {
      return null
    }
    indices.add(index)
  }
  return { indices, lands }
}

// Match one physical card for each side pick, in the order the cards were picked.
export function mainPickIndices(pool: DraftCard[], sidePicks: string[]) {
  const indices = new Set<number>()
  const remaining = [...sidePicks]
  pool.forEach(({ name }, index) => {
    const side = remaining.indexOf(name)
    if (side === -1) {
      indices.add(index)
    } else {
      remaining.splice(side, 1)
    }
  })
  return indices
}

export function startingDeck(
  pool: DraftCard[],
  main: boolean,
  saved?: string[],
  sidePicks: string[] = [],
) {
  const restored = saved && deckSelection(pool, saved)
  if (restored) {
    return restored
  }
  return {
    indices: main ? mainPickIndices(pool, sidePicks) : new Set<number>(),
    lands: emptyLandCounts(),
  }
}
