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
  sidePicks,
  error,
  submitting,
  onSubmit,
  onBack,
  actions,
  menu,
  exportList = false,
  submitLabel,
  submittingLabel = 'Starting game…',
}: {
  pool: DraftCard[]
  initialSide?: 'mainboard' | 'sideboard'
  suggestedDeck?: string[]
  savedDeck?: string[]
  sidePicks?: string[]
  error: string | null
  submitting?: boolean
  onSubmit?: (mainboard: string[], sideboard: string[]) => void
  onBack?: () => void
  actions?: ReactNode
  menu?: ReactNode
  exportList?: boolean
  submitLabel?: string
  submittingLabel?: string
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
  const [deck, setDeck] = useState(() => build(startingDeck(pool, draft, savedDeck, sidePicks)))
  const [exportNotice, setExportNotice] = useState('')
  async function exportDeck(download: boolean) {
    const rows = (cards: LibraryCard[]) => cards.map(({ quantity, name }) => `${quantity} ${name}`)
    const text =
      ['Deck', ...rows(deck.cards), '', 'Sideboard', ...rows(deck.sideboard)].join('\n') + '\n'
    try {
      if (download) {
        const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
        try {
          const link = document.createElement('a')
          link.href = url
          link.download = 'draft-deck.txt'
          link.click()
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 0)
        }
      } else {
        await navigator.clipboard.writeText(text)
      }
      setExportNotice(download ? 'Decklist downloaded.' : 'Decklist copied.')
    } catch {
      setExportNotice(
        download ? 'Could not download the decklist.' : 'Could not copy the decklist.',
      )
    }
  }
  const suggestion = suggestedDeck && deckSelection(pool, suggestedDeck)
  return (
    <DeckScreen
      deck={deck}
      startsOpen
      back="Saved pools"
      onBack={onBack ?? (() => {})}
      menu={menu}
      actions={
        <>
          {actions}
          {exportList && (
            <>
              <Button variant="secondary" size="compact" onClick={() => void exportDeck(false)}>
                Copy decklist
              </Button>
              <Button variant="secondary" size="compact" onClick={() => void exportDeck(true)}>
                Download .txt
              </Button>
              <span role="status">{exportNotice}</span>
            </>
          )}
          {suggestion && (
            <Button variant="secondary" size="compact" onClick={() => setDeck(build(suggestion))}>
              Auto-build
            </Button>
          )}
        </>
      }
      about={submitting ? submittingLabel : undefined}
      playLabel={submitLabel}
      note={error && <p role="alert">{error}</p>}
      onChange={setDeck}
      onPlay={
        onSubmit &&
        (() => {
          if (!submitting) {
            onSubmit(names(deck.cards), names(deck.sideboard))
          }
        })
      }
    />
  )
}
