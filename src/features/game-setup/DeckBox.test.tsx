import { afterEach, describe, expect, it, mock } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { EntryVariant } from '@shared/entry-variant'
import { RouterProvider } from '@shared/router'

let variant: EntryVariant = 'control'
void mock.module('@shared/entry-variant', () => ({ entryVariant: () => variant }))
// The bundled deck lists load through Vite's import.meta.glob, which Bun cannot evaluate.
void mock.module('./preconstructed', () => ({
  PRECONSTRUCTED_DECKS: [],
  COMMANDER_DECKS: [],
  pastedDeck: () => null,
}))
const restores: (() => void)[] = []
// GameSetupRoute migrates remembered decks when it loads.
page('/')
const { GameSetupRoute } = await import('./GameSetupRoute')
const { LandingPage } = await import('@features/landing/LandingPage')
const { CURATED_REPLAYS } = await import('@features/replay/curated-replays')
const { WhatsNewProvider } = await import('@features/whats-new/WhatsNewController')
restores.splice(0).forEach((restore) => restore())

afterEach(() => {
  restores.splice(0).forEach((restore) => restore())
  variant = 'control'
})

function storage(entries: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(entries))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  } as Storage
}

/** A page at [path] with [stored] local storage; restored after the test. */
function page(path: string, stored: Record<string, string> = {}): void {
  const url = new URL(path, 'https://forgeweb.app')
  const globals: Record<string, unknown> = {
    location: url,
    localStorage: storage(stored),
    sessionStorage: storage(),
    window: { location: url, localStorage: storage(stored), sessionStorage: storage() },
  }
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
    restores.push(() =>
      previous
        ? Object.defineProperty(globalThis, name, previous)
        : Reflect.deleteProperty(globalThis, name),
    )
  }
}

const remembered = JSON.stringify({
  id: 'pasted:Pasted deck',
  name: 'Pasted deck',
  content: '[Deck]\n60 Mountain',
  colors: [],
  cards: [],
  stats: { totalCards: 60, creatures: 0, nonCreatures: 0, lands: 60, manaCurve: {}, averageCmc: 0 },
  hasCommander: false,
  userOwned: false,
})

function setup(): string {
  return renderToStaticMarkup(
    <RouterProvider>
      <GameSetupRoute />
    </RouterProvider>,
  )
}

function home(): string {
  return renderToStaticMarkup(
    <RouterProvider>
      <WhatsNewProvider>
        <LandingPage screen="landing" login={null} about={null} />
      </WhatsNewProvider>
    </RouterProvider>,
  )
}

describe('deck box on /play/game', () => {
  it('sits above the lobby for a deck-box visitor with no remembered deck', () => {
    variant = 'deck-box'
    page('/play/game')
    const html = setup()
    expect(html).toContain('Play your own deck')
    expect(html).toContain('Paste your deck list')
    expect(html).toContain('No deck? Play a ready-made one')
    expect(html.indexOf('Play your own deck')).toBeLessThan(html.indexOf('What are you playing?'))
  })

  it('stays away for a remembered deck, a replay prefill, or the control arm', () => {
    variant = 'deck-box'
    page('/play/game', { 'forge:game:playerDeck': remembered })
    expect(setup()).not.toContain('Paste your deck list')

    page(`/play/game?replay=${CURATED_REPLAYS[0]!.id}`)
    expect(setup()).not.toContain('Paste your deck list')

    variant = 'control'
    page('/play/game')
    const html = setup()
    expect(html).not.toContain('Paste your deck list')
    expect(html).toContain('What are you playing?')
  })
})

describe('deck box on home', () => {
  it('replaces the description and the play link in the deck-box arm', () => {
    variant = 'deck-box'
    page('/')
    const html = home()
    expect(html).toContain('Play Magic in your browser')
    expect(html).toContain('Paste your deck list')
    expect(html).toContain('Play this deck')
    expect(html).not.toContain('Play a game')
    expect(html).toContain('Not affiliated with or endorsed by Wizards of the Coast.')
  })

  it('keeps today’s invitation in the control arm', () => {
    page('/')
    const html = home()
    expect(html).toContain('Pick a ready-made deck or paste your own. Free, and no account needed.')
    expect(html).toContain('href="/play/game"')
    expect(html).toContain('Play a game')
    expect(html).not.toContain('Paste your deck list')
  })
})
