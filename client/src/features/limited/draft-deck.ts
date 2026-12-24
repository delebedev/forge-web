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
  const indices = new Set<number>()
  const side = [...sidePicks]
  if (main) {
    pool.forEach(({ name }, i) => {
      const skip = side.indexOf(name)
      if (skip !== -1) {
        side.splice(skip, 1)
      } else {
        indices.add(i)
      }
    })
  }
  return { indices, lands: emptyLandCounts() }
}
