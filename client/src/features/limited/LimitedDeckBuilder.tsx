import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { DraftCard } from '@shared/api/contracts'
import type { CourseBuild } from '@shared/api/course-records'
import { basicLand, LAND_COLORS } from '@shared/cards/deck-builder'
import { DeckScreen } from '@features/decks/DeckScreen'
import { changeCardQuantity } from '@features/decks/deck-editing'
import { libraryCard, type DeckContent, type LibraryCard } from '@features/decks/deck-value'
import { Button } from '@shared/ui/Button'
import { DECK_SIZES, mainCount } from '@features/decks/deck-changes'
import { deckSelection, startingDeck } from './draft-deck'
import { limitedBuildRows, restoreLimitedBuild } from './limited-build-rows'

const names = (cards: LibraryCard[]) => cards.flatMap((c) => Array<string>(c.quantity).fill(c.name))

export function LimitedDeckBuilder({
  pool,
  initialSide,
  suggestedDeck,
  savedRows,
  savedBuild,
  sidePicks,
  error,
  submitting,
  onSubmit,
  onEdit,
  onBack,
  backLabel = 'Saved pools',
  submitLabel,
  actions,
  menu,
}: {
  pool: DraftCard[]
  initialSide?: 'mainboard' | 'sideboard'
  suggestedDeck?: string[]
  savedRows?: CourseBuild
  savedBuild?: DeckContent
  sidePicks?: string[]
  error: string | null
  submitting?: boolean
  onSubmit: (mainboard: string[], sideboard: string[]) => void
  onEdit?: (build: CourseBuild) => boolean | Promise<boolean>
  onBack?: () => void
  backLabel?: string
  submitLabel?: string
  actions?: ReactNode
  menu?: ReactNode
}) {
  const draft = initialSide === 'mainboard'
  const name = draft ? 'Draft deck' : 'Sealed deck'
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
      name,
      format: 'Limited',
      cards,
      commandZone: [],
      sideboard: rows(false),
    }
  }
  const [deck, setDeck] = useState(
    () =>
      savedBuild ??
      (savedRows
        ? restoreLimitedBuild(pool, savedRows, name)
        : build(startingDeck(pool, draft, undefined, sidePicks))),
  )
  const latest = useRef(deck)
  const edits = useRef(Promise.resolve())
  const live = useRef(false)
  useLayoutEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  function change(update: (now: DeckContent) => DeckContent) {
    edits.current = edits.current.then(async () => {
      const next = update(latest.current)
      if (
        next !== latest.current &&
        !submitting &&
        (await onEdit?.(limitedBuildRows(next))) !== false
      ) {
        latest.current = next
        setDeck(next)
      }
    })
  }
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
            <Button
              variant="secondary"
              size="compact"
              onClick={() => change(() => build(suggestion))}
            >
              Auto-build
            </Button>
          )}
        </>
      }
      about={submitting ? 'Starting game…' : undefined}
      note={error && <p role="alert">{error}</p>}
      onChange={change}
      playLabel={submitLabel}
      onPlay={() => {
        void edits.current.then(() => {
          if (live.current && !submitting && mainCount(latest.current) >= DECK_SIZES.limited) {
            onSubmit(names(latest.current.cards), names(latest.current.sideboard))
          }
        })
      }}
    />
  )
}
