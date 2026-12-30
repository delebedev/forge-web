import type { DeckDetail } from '@shared/api/contracts'
import { loadStarterDecks, type parseStarterDeck } from '../../../../content/decks/starter-decks'

const lists = import.meta.glob<string>(['./Pauper *.txt', './commander/*.txt'], {
  base: '../../../../content/decks',
  query: '?raw',
  import: 'default',
  eager: true,
})

export function preconstructedDeck({
  request,
  preview,
  text,
  totalCards,
}: ReturnType<typeof parseStarterDeck> & {
  text: string
  preview?: { colors: string[]; cover: string; description: string }
}): DeckDetail {
  const name = preview ? request.name.replace(/^Pauper /, '') : request.name
  const commander = request.commandZone[0]
  const colors = preview?.colors ?? []
  return {
    id: `precon:${name}`,
    name,
    content: text,
    colors,
    description: preview?.description,
    cards: preview ? [{ name: preview.cover, quantity: 1, colors, cmc: 1 }] : [],
    ...(commander && {
      commandZone: [{ name: commander.cardName, quantity: 1, colors: [], cmc: 0 }],
    }),
    stats: { totalCards, creatures: 0, nonCreatures: 0, lands: 0, manaCurve: {}, averageCmc: 0 },
    hasCommander: Boolean(commander),
    userOwned: false,
  }
}

const starterDecks = loadStarterDecks((file) => lists[`./${file}`]).map(({ preview, ...deck }) =>
  preconstructedDeck({ ...deck, preview: preview && { ...preview, colors: [preview.color] } }),
)

export const PRECONSTRUCTED_DECKS = starterDecks.filter((deck) => !deck.hasCommander)
export const COMMANDER_DECKS = starterDecks.filter((deck) => deck.hasCommander)

export function startersFor(format: 'commander' | 'constructed' | 'draft'): DeckDetail[] {
  if (format === 'draft') {
    return []
  }
  return format === 'commander' ? COMMANDER_DECKS : PRECONSTRUCTED_DECKS
}
