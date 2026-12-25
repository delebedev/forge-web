import { expect, mock, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { DeckView } from './deck-value'

// The bundled deck lists load through Vite's import.meta.glob, which Bun cannot evaluate.
void mock.module('@features/game-setup/preconstructed', () => ({
  PRECONSTRUCTED_DECKS: [],
  COMMANDER_DECKS: [],
  startersFor: () => [],
  pastedDeck: () => null,
}))
const { LibraryDeck } = await import('./LibraryDeck')
const { savedDeck } = await import('./deck-value')

function playButton(forests: number, commandZone: DeckView['mainDeck'] = []) {
  const nothing = () => {}
  const html = renderToStaticMarkup(
    <LibraryDeck
      deck={savedDeck(
        {
          id: 'deck',
          name: 'Deck',
          format: commandZone.length ? 'Commander' : 'Timeless',
          mainDeck: [{ cardName: 'Forest', quantity: forests }],
          sideboard: [],
          commandZone,
        },
        new Map(),
      )}
      busy={false}
      takesFocus={false}
      onBack={nothing}
      onPlay={nothing}
      onEdit={nothing}
      onRename={nothing}
      onDuplicate={nothing}
      onDelete={nothing}
    />,
  )
  return html.match(/<button[^>]*>Play<\/button>/)![0]
}

test('only a deck of the right size can be played, and the button says what is missing', () => {
  expect(playButton(42)).toMatch(/disabled=""/)
  expect(playButton(42)).toContain('title="42/60 cards"')
  expect(playButton(99, [{ cardName: 'Ezuri, Renegade Leader', quantity: 1 }])).not.toMatch(
    /disabled=""/,
  )
})
