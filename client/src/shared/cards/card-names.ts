/** Every name a player can give when an effect asks for one, and the search over them. */
import { releaseAssetBytes } from '@engine/worker/browser-release'
import { cardSearchKey } from './card-search'

export interface CardName {
  name: string
  /** What finds it: its own name first, then names other printings carry. */
  keys: string[]
}

interface CatalogCard {
  name: string
  linkedFaces?: { name?: string }[]
  searchNames?: string[]
}

/** Digital-only rebalanced versions repeat a printed card's name behind this mark. */
const REBALANCED = /^A-/

/** Forge takes the name of one face, so "Fire // Ice" is offered as Fire and as Ice. */
export function namesOfCards(cards: CatalogCard[]): CardName[] {
  const keys = new Map<string, string[]>()
  for (const card of cards) {
    const faces = [card.name, ...(card.linkedFaces ?? []).map((face) => face.name ?? '')].filter(
      (name) => name && !name.includes('//') && !REBALANCED.test(name),
    )
    for (const face of faces) {
      if (!keys.has(face)) {
        keys.set(face, [cardSearchKey(face)])
      }
    }
    if (faces[0] === card.name) {
      const others = (card.searchNames ?? []).filter(
        (name) => !name.includes('//') && !faces.includes(name),
      )
      keys.get(card.name)!.push(...others.map(cardSearchKey))
    }
  }
  return Array.from(keys, ([name, found]) => ({ name, keys: found }))
}

let loading: Promise<CardName[]> | null = null

/**
 * Reads the names alone out of the release's card file. The full card index also needs the image
 * map and checks every row, which would hold up a game.
 */
export function loadCardNames(): Promise<CardName[]> {
  loading ??= releaseAssetBytes('catalog/card-index.json.br')
    .then((bytes) => {
      const { cards } = JSON.parse(new TextDecoder().decode(bytes)) as { cards: CatalogCard[] }
      return namesOfCards(cards)
    })
    .catch((error: unknown) => {
      loading = null
      throw error
    })
  return loading
}

export function installCardNamesForTest(names: CardName[] | null): void {
  loading = names && Promise.resolve(names)
}

const { compare } = new Intl.Collator('en')

/**
 * The names [query] may mean, best first: the name as typed, names in [seen], names that start
 * with it, then names that contain it and cards found by another printed name.
 */
export function suggestCardNames(
  names: CardName[],
  query: string,
  seen: ReadonlySet<string> = new Set(),
  limit = 8,
): string[] {
  const key = cardSearchKey(query)
  if (!key) {
    return []
  }
  const typed = query.trim().toLowerCase()
  const rank = ({ name, keys }: CardName) =>
    name.toLowerCase() === typed
      ? 0
      : keys.includes(key)
        ? 1
        : seen.has(name)
          ? 2
          : keys[0]!.startsWith(key)
            ? 3
            : 4
  return names
    .filter(({ keys }) => keys.some((candidate) => candidate.includes(key)))
    .map((entry) => ({ name: entry.name, rank: rank(entry) }))
    .sort((a, b) => a.rank - b.rank || compare(a.name, b.name))
    .slice(0, limit)
    .map(({ name }) => name)
}
