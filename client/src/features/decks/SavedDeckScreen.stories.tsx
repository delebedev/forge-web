import { useCallback, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, within } from 'storybook/test'
import { sessionStore } from '@shared/browser-storage'
import { installCardIndexForTest, loadedCardIndex } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { basicLand, LAND_COLORS } from '@shared/cards/deck-builder'
import type { DecklistChecker } from '@shared/cards/parse-decklist'
import { Button } from '@shared/ui/Button'
import { BrowserDecks } from './browser-decks'
import type { DeckSession } from './deck-session'
import { DeckScreen } from './DeckScreen'
import { libraryCard, savedDeck } from './deck-value'
import { DecksStore } from './decks-store'
import { SavedDeckScreen } from './SavedDeckScreen'

// Survive a reload in this tab without reading or replacing the player's decks.
const key = 'storybook:unfinished-deck'
const index = testCardIndex(
  LAND_COLORS.map((name, i) => ({ name, grpId: i + 1, types: 'Basic Land' })),
)
const browser = new BrowserDecks({
  getItem: () => sessionStore.getItem(key),
  setItem: (_, value) => sessionStore.setItem(key, value),
  removeItem: () => sessionStore.removeItem(key),
})
const guest = new DecksStore(
  {
    snapshot: () => ({ guest: true, player: null, ready: true, isAuthenticated: false }),
    subscribe: () => () => {},
  },
  undefined,
  async () => index,
  browser,
)

function Editor({ session }: { session: DeckSession }) {
  const [plays, setPlays] = useState(0)
  const [backs, setBacks] = useState(0)
  const [failDelete, setFailDelete] = useState<() => void>()
  const [reply, setReply] = useState<() => void>()
  const check = useCallback<DecklistChecker>(
    () =>
      new Promise((resolve) => {
        setReply(() => () => {
          resolve({ mainboard: [], sideboard: [], commandZone: [], errors: [] })
          setReply(undefined)
        })
      }),
    [],
  )
  return (
    <SavedDeckScreen
      session={session}
      checker={check}
      actions={
        <>
          <span>Plays: {plays}</span>
          <span>Backs: {backs}</span>
          {failDelete && (
            <button type="button" onClick={failDelete}>
              Fail delete
            </button>
          )}
          {reply && (
            <Button variant="secondary" size="compact" onClick={reply}>
              Accept validation
            </Button>
          )}
        </>
      }
      back="Decks"
      onBack={() => setBacks((n) => n + 1)}
      onDuplicate={fn()}
      onDelete={() =>
        new Promise((resolve) =>
          setFailDelete(() => () => {
            setFailDelete(undefined)
            resolve(null)
          }),
        )
      }
      onPlay={() => setPlays((n) => n + 1)}
    />
  )
}

export default {
  title: 'Decks/Saved deck',
  parameters: { layout: 'fullscreen' },
} satisfies Meta

export const Unfinished: StoryObj = {
  beforeEach: () => {
    const previous = loadedCardIndex()
    installCardIndexForTest(index)
    return () => {
      installCardIndexForTest(previous)
      sessionStore.removeItem(key)
    }
  },
  loaders: [
    async () => {
      const [kept] = browser.list()
      const session = kept
        ? await guest.open(kept.id)
        : guest.create({
            name: 'Woodland',
            format: 'Timeless',
            cards: [libraryCard(basicLand('Forest'), 42)],
            sideboard: [],
            commandZone: [],
          })
      return { session }
    },
  ],
  render: (_, { loaded }) => <Editor session={loaded['session']} />,
}

export const UnavailableCatalog: StoryObj = {
  beforeEach: () => {
    const previous = loadedCardIndex()
    installCardIndexForTest(null)
    return () => installCardIndexForTest(previous)
  },
  render: () => (
    <DeckScreen
      deck={savedDeck(
        {
          id: 'offline-deck',
          name: 'Saved deck',
          format: 'Timeless',
          mainDeck: [{ cardName: 'ReopenedRowMarker example', quantity: 2 }],
          sideboard: [],
          commandZone: [],
        },
        null,
      )}
      about="Saved"
      back="Decks"
      onBack={fn()}
    />
  ),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const row = await page.findByRole('button', { name: 'ReopenedRowMarker example, 2 copies' })
    await expect(row).toBeVisible()
    await expect(row).not.toHaveAttribute('aria-label')
    await expect(row.closest('.rr-block')).not.toBeNull()
    await expect(within(row).queryByRole('img')).toBeNull()
  },
}
