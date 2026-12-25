import { useEffect, useMemo, useRef, useState } from 'react'
import { MAX_DECK_NAME_LENGTH } from '@contract/wire-schemas'
import { deckSizeProblem } from '@features/game-setup/deck-size'
import type { DraftCard } from '@shared/api/contracts'
import { BasicLands } from '@shared/cards/BasicLands'
import {
  basicLand,
  emptyLandCounts,
  LAND_COLORS,
  SIDEBOARD,
  type LandName,
} from '@shared/cards/deck-builder'
import { validateDecklist } from '@shared/cards/parse-decklist'
import { trackDeckSaved } from '@shared/observability/analytics'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { CardSearch } from './CardSearch'
import {
  cardProblems,
  changeCardQuantity,
  checkedDeck,
  legalityErrors,
  moveDeckCard,
  type EditableSection,
} from './deck-editing'
import { libraryCard, type DeckDraft, type LibraryCard, type SavedDeck } from './deck-value'
import { DeckColors } from './DeckColors'
import { DeckLayout, DeckSurface } from './DeckSurface'
import { decksStore } from './decks-store'
import styles from './DeckEditor.module.css'

/** A pause in the player's changes, so the engine checks a deck and not every step towards it. */
const CHECK_AFTER_MS = 600

/** Why the engine would refuse the deck. It keeps the last answer while a new one is on its way. */
function useLegality(deck: DeckDraft): string[] {
  const [errors, setErrors] = useState<string[]>([])
  const { text, gameType } = checkedDeck(deck)
  const empty = !deck.cards.length && !deck.commandZone.length
  useEffect(() => {
    if (empty) {
      return
    }
    let active = true
    const wait = setTimeout(() => {
      void validateDecklist(text, gameType).then((result) => {
        if (active) {
          setErrors(result.ok ? [] : legalityErrors(result.errors))
        }
      })
    }, CHECK_AFTER_MS)
    return () => {
      active = false
      clearTimeout(wait)
    }
  }, [text, gameType, empty])
  return empty ? [] : errors
}

const count = (cards: LibraryCard[]) => cards.reduce((sum, card) => sum + card.quantity, 0)

/** Builds a deck: cards to add on the left, the deck itself beside them. */
export function DeckEditor({
  initialDeck,
  onSaved,
  onCancel,
}: {
  initialDeck: DeckDraft
  /** Called only while the editor is still open. */
  onSaved: (deck: SavedDeck) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initialDeck.name)
  const [sections, setSections] = useState({
    mainboard: initialDeck.cards,
    sideboard: initialDeck.sideboard,
  })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  const { mainboard, sideboard } = sections
  const draft: DeckDraft = { ...initialDeck, name: name.trim(), cards: mainboard, sideboard }
  const { commandZone } = draft
  const errors = useLegality(draft)
  const problems = useMemo(
    () =>
      cardProblems(
        errors,
        [...commandZone, ...mainboard, ...sideboard].map((card) => card.name),
      ),
    [errors, commandZone, mainboard, sideboard],
  )
  const cardCount = count(mainboard) + count(commandZone)
  const size = deckSizeProblem({ cardCount, hasCommander: commandZone.length > 0 })
  const lands = emptyLandCounts()
  for (const land of LAND_COLORS) {
    lands[land] = mainboard.find((card) => card.name === land)?.quantity ?? 0
  }

  function change(section: EditableSection, card: LibraryCard, delta: number) {
    setSections((now) => ({ ...now, [section]: changeCardQuantity(now[section], card, delta) }))
  }
  const add = (section: EditableSection) => (card: DraftCard) =>
    change(section, libraryCard(card, 1), 1)
  const changeLand = (land: LandName, delta: number) =>
    change('mainboard', libraryCard(basicLand(land), 1), delta)
  const sectionOf = (pile: string): EditableSection =>
    pile === SIDEBOARD ? 'sideboard' : 'mainboard'

  async function save() {
    setSaving(true)
    setSaveError(null)
    try {
      const saved = await decksStore.saveDeck(draft)
      if (saved) {
        trackDeckSaved(saved, initialDeck.id ? 'update' : 'create')
      }
      if (!open.current) {
        return
      }
      if (saved) {
        onSaved(saved)
      } else {
        setSaveError('Your account changed. Reopen this deck before saving.')
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save your deck.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DeckLayout
      busy={saving}
      side={
        <>
          <CardSearch onAdd={add('mainboard')} onAddToSideboard={add('sideboard')} />
          <BasicLands
            counts={lands}
            onAdd={(land) => changeLand(land, 1)}
            onRemove={(land) => changeLand(land, -1)}
          />
        </>
      }
    >
      <DeckSurface
        label="Your deck"
        title={
          <TextField
            className={styles.name}
            placeholder="Deck name"
            aria-label="Deck name"
            maxLength={MAX_DECK_NAME_LENGTH}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        }
        about={
          <>
            <DeckColors
              colors={[...new Set([...commandZone, ...mainboard].flatMap((card) => card.colors))]}
            />
            <span>{size ?? `${cardCount} cards`}</span>
          </>
        }
        cards={{ commandZone, cards: mainboard, sideboard }}
        problems={problems}
        onCardClick={(card, pile) => change(sectionOf(pile), card, -1)}
        onCardMove={(card, pile) =>
          setSections((now) => moveDeckCard(now, sectionOf(pile), card.name))
        }
        note={
          <>
            {saveError && <p role="alert">{saveError}</p>}
            <div role="status" className={styles.problems}>
              {errors.map((error) => (
                <p key={error}>{error}</p>
              ))}
            </div>
          </>
        }
      >
        <div className={styles.actions}>
          <Button variant="secondary" size="compact" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="compact"
            disabled={cardCount === 0 || !draft.name}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : initialDeck.id ? 'Save' : 'Create'}
          </Button>
        </div>
      </DeckSurface>
    </DeckLayout>
  )
}
