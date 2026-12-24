import { afterEach, expect, mock, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { DeckDetail } from '@shared/api/contracts'
import { RouterProvider } from '@shared/router'
import { authStore } from '@shared/auth/auth'
import { decksStore } from '@features/decks/decks-store'

// The bundled deck lists load through Vite's import.meta.glob, which Bun cannot evaluate.
void mock.module('./preconstructed', () => ({
  PRECONSTRUCTED_DECKS: [],
  COMMANDER_DECKS: [],
  pastedDeck: () => null,
}))
const { GameSetup } = await import('./GameSetup')

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
  authStore.clear()
})

const deck = (id: string, name: string, cards: number, commander = false) => ({
  id,
  playerId: 'player-1',
  name,
  format: commander ? 'Commander' : 'Timeless',
  mainDeck: [{ cardName: 'Mountain', quantity: cards - (commander ? 1 : 0) }],
  sideboard: [],
  commandZone: commander ? [{ cardName: 'Krenko, Mob Boss', quantity: 1 }] : [],
})

async function setup(
  gameType: 'constructed' | 'commander',
  playerDeck: DeckDetail | null = null,
): Promise<string> {
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    String(input).includes('/api/decks')
      ? Response.json([
          deck('short', 'Burn Sketch', 42),
          deck('ready', 'Mono Red', 60),
          deck('goblins', 'Goblin Pile', 87, true),
        ])
      : new Response(null, { status: 404 })) as typeof fetch
  authStore.setAuthenticated({ id: 'player-1', name: 'Test Player' })
  await decksStore.fetchDecks(true)
  return renderToStaticMarkup(
    <RouterProvider>
      <GameSetup
        initialGameType={gameType}
        playerDeck={playerDeck}
        opponentDeck={null}
        onBrowseOpponentDecks={() => {}}
        onChooseOpponentDeck={() => {}}
        onChooseDeck={() => {}}
        onRefreshDeck={() => {}}
        onStartDefault={() => {}}
        browserAvailability={{ status: 'available' }}
      />
    </RouterProvider>,
  )
}

test('an undersized Constructed deck is listed with its count and a link to Decks', async () => {
  const html = await setup('constructed')
  expect(html).toContain('aria-label="Mono Red 60 cards"')
  expect(html).toContain(
    'role="group" aria-label="Burn Sketch can&#x27;t be played yet: 42/60 cards"',
  )
  expect(html).not.toContain('aria-label="Burn Sketch 42 cards"')
  expect(html).toContain('href="/decks/short" aria-label="Open Burn Sketch in Decks"')
  expect(html).not.toContain('Goblin Pile')
})

test('a Commander deck that is not exactly 100 cards is listed with its count', async () => {
  const html = await setup('commander')
  expect(html).toContain('Goblin Pile can&#x27;t be played yet: 87/100 cards')
  expect(html).toContain('href="/decks/goblins" aria-label="Open Goblin Pile in Decks"')
  expect(html).not.toContain('Burn Sketch')
})

test('a remembered pick that Decks has since trimmed below 60 cannot start a game', async () => {
  const remembered = {
    id: 'short',
    name: 'Burn Sketch',
    colors: [],
    cards: [],
    stats: {
      totalCards: 60,
      creatures: 0,
      nonCreatures: 0,
      lands: 0,
      manaCurve: {},
      averageCmc: 0,
    },
    hasCommander: false,
    userOwned: true,
  }
  const html = await setup('constructed', remembered)
  expect(html).not.toContain('<h3>Burn Sketch</h3>')
  expect(html).toContain('<h3>Choose your deck</h3>')
  expect(html).toMatch(
    /<button type="button" class="public-primary" disabled="">Start game<\/button>/,
  )
})
