import { useEffect, useState } from 'react'
import { loadCardIndex, loadedCardIndex, type CardIndex } from '@shared/cards/card-index'

export function useCardIndex(): { index: CardIndex | null; failed: boolean; retry: () => void } {
  const [index, setIndex] = useState(loadedCardIndex)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (index || failed) {
      return
    }
    let active = true
    loadCardIndex().then(
      (loaded) => active && setIndex(loaded),
      () => active && setFailed(true),
    )
    return () => {
      active = false
    }
  }, [index, failed])
  return { index, failed, retry: () => setFailed(false) }
}
