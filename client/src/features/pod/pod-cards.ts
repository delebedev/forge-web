import { useMemo } from 'react'
import type { DraftCard } from '@shared/api/contracts'
import type { CardIndex } from '@shared/cards/card-index'
import { indexDraftCard, webDraftCard } from '@shared/cards/catalog'

export function usePodCards(names: string[] | undefined, index: CardIndex | null): DraftCard[] {
  // Room snapshots can repeat the same offer when another player picks or reconnects.
  const key = JSON.stringify(names ?? [])
  return useMemo(
    () =>
      (JSON.parse(key) as string[]).map((name) => {
        const card = index?.card(name)
        return card ? indexDraftCard(card) : webDraftCard(name)
      }),
    [index, key],
  )
}
