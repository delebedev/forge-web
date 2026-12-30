import { constructedDeckInfo } from '../../../../content/decks/constructed/inventory'
import { parseStarterDeck } from '../../../../content/decks/starter-decks'
import { preconstructedDeck } from './preconstructed'

const lists = import.meta.glob<string>('../../../../content/decks/constructed/*.txt', {
  query: '?raw',
  import: 'default',
  eager: true,
})

export const constructedDecks = constructedDeckInfo.map(({ name, ...preview }) => {
  const text = lists[`../../../../content/decks/constructed/${name}.txt`]
  if (!text) {
    throw new Error(`Missing Constructed deck: ${name}`)
  }
  return preconstructedDeck({ ...parseStarterDeck(name, text), text, preview })
})
