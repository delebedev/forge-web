import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { DeckDetail } from '@shared/api/contracts'
import { RouterProvider } from '@shared/router'
import { authStore } from '@shared/auth/auth'
import { decksStore } from '@features/decks/decks-store'
import { installCardIndexForTest } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'

// The bundled deck lists load through Vite's import.meta.glob, which Bun cannot evaluate.
void mock.module('./preconstructed', () => ({
  PRECONSTRUCTED_DECKS: [],
  COMMANDER_DECKS: [],
  startersFor: () => [],
}))
const { GameSetup } = await import('./GameSetup')

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
  authStore.clear()
  installCardIndexForTest(null)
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
  opponent?: DeckDetail,
): Promise<string> {
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    String(input).includes('/api/decks')
      ? Response.json([
          deck('short', 'Burn Sketch', 42),
          deck('ready', 'Mono Red', 60),
          deck('goblins', 'Goblin Pile', 87, true),
        ])
      : new Response(null, { status: 404 })) as typeof fetch
  installCardIndexForTest(
    testCardIndex([
      { grpId: 1, name: 'Mountain', types: 'Basic Land' },
      { grpId: 2, name: 'Krenko, Mob Boss', types: 'Legendary Creature', canBeCommander: true },
    ]),
  )
  authStore.setAuthenticated({ id: 'player-1', name: 'Test Player' })
  await decksStore.fetchDecks(true)
  return renderToStaticMarkup(
    <RouterProvider>
      <GameSetup
        initialGameType={gameType}
        playerDeck={playerDeck}
        rememberedOpponent={opponent}
        onChooseDeck={() => {}}
        onShowDeck={() => {}}
        onStartDefault={() => {}}
        browserAvailability={{ status: 'available' }}
      />
    </RouterProvider>,
  )
}

/** An unfinished deck's tile says what is missing where a finished one says what it is. */
const unfinished = (name: string, cards: number, problem: string) =>
  new RegExp(`aria-label="${name} ${cards} cards"(?:(?!</button>).)*<span>${problem}</span>`)

test('an undersized Constructed deck is listed with what it lacks', async () => {
  const html = await setup('constructed')
  expect(html).toContain('aria-label="Mono Red 60 cards"')
  expect(html).toMatch(unfinished('Burn Sketch', 42, '42/60 cards'))
  expect(html).not.toContain('Goblin Pile')
})

test('a Commander deck that is not exactly 100 cards is listed with its count', async () => {
  const html = await setup('commander')
  expect(html).toMatch(unfinished('Goblin Pile', 87, '87/100 cards'))
  expect(html).not.toContain('Burn Sketch')
})

const remembered = (id: string, name: string): DeckDetail => ({
  id,
  name,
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
})

test('a remembered pick that Decks has since trimmed below 60 cannot start a game', async () => {
  const html = await setup('constructed', remembered('short', 'Burn Sketch'))
  expect(html).not.toContain('<h3>Burn Sketch</h3>')
  expect(html).toContain('<h3>Choose your deck</h3>')
  expect(html).toMatch(
    /<button type="button" class="public-primary" disabled="">Start game<\/button>/,
  )
})

test('picks remembered from before their deck moved to the account stay chosen', async () => {
  const picked = remembered('pasted:1', 'Mono Red')
  const moved = spyOn(decksStore, 'currentId').mockImplementation((id) =>
    id === 'pasted:1' ? 'ready' : id,
  )
  try {
    const html = await setup('constructed', picked, picked)
    expect(html.match(/<h3>Mono Red<\/h3>/g)).toHaveLength(2)
    expect(html).toMatch(
      /<button(?=[^>]*aria-label="Mono Red 60 cards")(?=[^>]*aria-pressed="true")/,
    )
  } finally {
    moved.mockRestore()
  }
})
