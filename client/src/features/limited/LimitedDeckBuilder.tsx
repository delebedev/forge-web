import { useState, type ReactNode } from 'react'
import type { DraftCard } from '@shared/api/contracts'
import { basicLand, LAND_COLORS } from '@shared/cards/deck-builder'
import { DeckScreen } from '@features/decks/DeckScreen'
import { changeCardQuantity } from '@features/decks/deck-editing'
import { libraryCard, type DeckContent, type LibraryCard } from '@features/decks/deck-value'
import { Button } from '@shared/ui/Button'
import { deckSelection, startingDeck } from './draft-deck'

const names = (cards: LibraryCard[]) => cards.flatMap((c) => Array<string>(c.quantity).fill(c.name))

export function LimitedDeckBuilder({
  pool,
  initialSide,
  suggestedDeck,
  savedDeck,
  savedBuild,
  sidePicks,
  error,
  submitting,
  onSubmit,
  onBack,
  backLabel = 'Saved pools',
  submitLabel,
  actions,
  menu,
}: {
  pool: DraftCard[]
  initialSide?: 'mainboard' | 'sideboard'
  suggestedDeck?: string[]
  savedDeck?: string[]
  savedBuild?: DeckContent
  sidePicks?: string[]
  error: string | null
  submitting?: boolean
  onSubmit: (mainboard: string[], sideboard: string[]) => void
  onBack?: () => void
  backLabel?: string
  submitLabel?: string
  actions?: ReactNode
  menu?: ReactNode
}) {
  const draft = initialSide === 'mainboard'
  function build({ indices, lands }: ReturnType<typeof startingDeck>): DeckContent {
    const rows = (main: boolean) =>
      pool.reduce<LibraryCard[]>(
        (list, card, i) =>
          indices.has(i) === main ? changeCardQuantity(list, libraryCard(card, 1), 1) : list,
        [],
      )
    const cards = rows(true)
    for (const name of LAND_COLORS) {
      if (lands[name]) {
        cards.push(libraryCard(basicLand(name), lands[name]))
      }
    }
    return {
      name: draft ? 'Draft deck' : 'Sealed deck',
      format: 'Limited',
      cards,
      commandZone: [],
      sideboard: rows(false),
    }
  }
  const [deck, setDeck] = useState(
    () => savedBuild ?? build(startingDeck(pool, draft, savedDeck, sidePicks)),
  )
  const suggestion = suggestedDeck && deckSelection(pool, suggestedDeck)
  return (
    <DeckScreen
      deck={deck}
      startsOpen
      back={backLabel}
      onBack={onBack ?? (() => {})}
      menu={menu}
      actions={
        <>
          {actions}
          {suggestion && (
            <Button variant="secondary" size="compact" onClick={() => setDeck(build(suggestion))}>
              Auto-build
            </Button>
          )}
        </>
      }
      about={submitting ? 'Starting game…' : undefined}
      note={error && <p role="alert">{error}</p>}
      onChange={setDeck}
      playLabel={submitLabel}
      onPlay={() => {
        if (!submitting) {
          onSubmit(names(deck.cards), names(deck.sideboard))
        }
      }}
    />
  )
}
