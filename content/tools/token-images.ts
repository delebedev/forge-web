/**
 * Chooses a picture for each Forge token script.
 *
 * Many tokens share a name: a black 2/2 Zombie and a blue 3/3 Zombie are
 * different tokens. The script says which one a card makes, so its colours,
 * size, types and rules pick the printing, not the name alone.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Printing = {
  name: string
  isToken: boolean
  colors: string
  size: string
  types: Set<string>
  rules: Set<string>
  normal: string
  releasedAt: string
  id: string
}

const COLOR_LETTERS: Record<string, string> = {
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
  all: 'WUBRG',
}

const CARD_TYPES = new Set(
  'artifact battle creature dungeon enchantment instant land planeswalker sorcery'.split(' '),
)

const words = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9+]+/g) ?? [])
const sortedLetters = (letters: string[]) => [...letters.join('')].sort().join('')
const text = (value: unknown) => (typeof value === 'string' ? value : '')
const size = (power: string, toughness: string) => (power ? `${power}/${toughness}` : '')

export const isTokenLayout = (layout: string) => layout === 'token' || layout.endsWith('_token')

/** The pictured faces of one Scryfall card. */
export function printingsOf(card: Record<string, unknown>): Printing[] {
  const isToken = isTokenLayout(text(card['layout']))
  const faces = Array.isArray(card['card_faces'])
    ? (card['card_faces'] as Record<string, unknown>[])
    : [card]
  return faces.flatMap((face) => {
    const images = (face['image_uris'] ?? card['image_uris']) as Record<string, unknown> | undefined
    const normal = text(images?.['normal'])
    if (!normal) {
      return []
    }
    const types = words(text(face['type_line'] ?? card['type_line']))
    types.delete('token')
    return [
      {
        name: text(face['name']).trim().toLowerCase(),
        isToken,
        colors: sortedLetters((face['colors'] ?? card['colors'] ?? []) as string[]),
        size: size(text(face['power']), text(face['toughness'])),
        types,
        rules: words(text(face['oracle_text'])),
        normal,
        releasedAt: text(card['released_at']),
        id: text(card['id']),
      },
    ]
  })
}

/** Script name to script text, for every token script in `directory`. */
export function readTokenScripts(directory: string): Map<string, string> {
  return new Map(
    readdirSync(directory)
      .filter((file) => file.endsWith('.txt'))
      .sort()
      .map((file) => [file.slice(0, -'.txt'.length), readFileSync(join(directory, file), 'utf8')]),
  )
}

/** How much two word sets share, from 0 to 1; two empty sets are the same. */
function overlap(left: Set<string>, right: Set<string>): number {
  const all = new Set([...left, ...right])
  return all.size === 0 ? 1 : [...left].filter((word) => right.has(word)).length / all.size
}

/**
 * The picture of each script, or null when Scryfall has none under that name.
 * A token printed only as a card, such as a dungeon or a conjured one, takes the card's
 * picture; a card of that name and another card type is not the same thing.
 */
export function tokenImages(
  scripts: Map<string, string>,
  printings: Printing[],
): Map<string, string | null> {
  const byName = Map.groupBy(printings, (printing) => printing.name)
  return new Map(
    [...scripts].map(([script, source]) => {
      // A transforming token's second face follows its first; the first is the token a card makes.
      const front = source.split(/^ALTERNATE/m)[0]!
      const field = (key: string) =>
        front.match(new RegExp(`^${key}:(.*)$`, 'm'))?.[1]?.trim() ?? ''
      const name = field('Name')
        .replace(/ Token$/, '')
        .toLowerCase()
      const colors = sortedLetters(
        field('Colors')
          .split(',')
          .map((color) => COLOR_LETTERS[color.trim()] ?? ''),
      )
      const types = words(field('Types'))
      const rules = words(field('Oracle').replaceAll('\\n', ' '))
      // A token's own printing comes before a card. Then types decide, then colour and size; rules part tokens that are alike in all three.
      const score = (printing: Printing) =>
        10_000 * Number(printing.isToken) +
        1000 * overlap(printing.types, types) +
        11 * Number(printing.colors === colors) +
        10 * Number(printing.size === field('PT')) +
        overlap(printing.rules, rules)
      const [best] = (byName.get(name) ?? [])
        .filter(
          (printing) =>
            printing.isToken || !types.intersection(printing.types).isDisjointFrom(CARD_TYPES),
        )
        .toSorted(
          (a, b) =>
            score(b) - score(a) ||
            b.releasedAt.localeCompare(a.releasedAt) ||
            b.id.localeCompare(a.id),
        )
      return [script, best?.normal ?? null]
    }),
  )
}
