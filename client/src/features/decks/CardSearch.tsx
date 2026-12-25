import { useEffect, useState } from 'react'
import type { DraftCard } from '@shared/api/contracts'
import { CardGrid } from '@shared/cards/CardPiles'
import { indexDraftCard } from '@shared/cards/catalog'
import { loadCardIndex } from '@shared/cards/card-index'
import { trackDeckSearch } from '@shared/observability/analytics'
import { TextField } from '@shared/ui/Field'
import styles from './CardSearch.module.css'

const SHORTEST_QUERY = 2

type Found = { query: string; cards: DraftCard[] | null }

/** Finds cards by name, shown as pictures to add to a deck or its sideboard. */
export function CardSearch({
  onAdd,
  onAddToSideboard,
}: {
  onAdd: (card: DraftCard) => void
  onAddToSideboard: (card: DraftCard) => void
}) {
  const [text, setText] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const query = text.trim()
  const short = query.length < SHORTEST_QUERY

  useEffect(() => {
    if (short) {
      return
    }
    let active = true
    async function search() {
      const index = await loadCardIndex().catch(() => null)
      if (!active) {
        return
      }
      const cards = index && index.search(query).map(indexDraftCard)
      setFound({ query, cards })
      trackDeckSearch({
        queryLength: query.length,
        outcome: cards ? 'success' : 'network',
        ...(cards && { resultCount: cards.length }),
      })
    }
    const wait = setTimeout(() => void search(), 300)
    return () => {
      active = false
      clearTimeout(wait)
    }
  }, [query, short])

  return (
    <section className={styles.search} aria-label="Add cards">
      <TextField
        autoFocus
        placeholder="Search cards to add"
        aria-label="Search cards"
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <div className={styles.results}>
        {short || !found ? null : found.cards?.length ? (
          <CardGrid cards={found.cards} onCardClick={onAdd} onCardMove={onAddToSideboard} />
        ) : found.cards ? (
          <p role="status">No card is called “{found.query}”.</p>
        ) : (
          <p role="alert">The cards did not load. Search again.</p>
        )}
      </div>
    </section>
  )
}
