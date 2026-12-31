// Compares the page's Commander rules with Forge's over the whole catalog: `./leyline/gradlew -p browser-engine
// commanderCheck`. ForgeCommanderRules.kt writes the card index and Forge's answers to <dir>.
//
// bun browser-engine/tools/commander-check.ts <dir>

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { catalogCards, matchingCards } from '../../client/src/features/decks/cards-to-add.ts'
import { CardIndex } from '../../client/src/shared/cards/card-index.ts'
import { indexDraftCard } from '../../client/src/shared/cards/catalog.ts'
import {
  canPair,
  commanderColors,
  type CommanderColors,
} from '../../client/src/shared/cards/commander.ts'

interface ForgeRules {
  allowed: { commanders: number[]; cards: string }[]
  pairs: [number, number][]
}

const read = (name: string): unknown =>
  JSON.parse(readFileSync(path.join(process.argv[2]!, name), 'utf8'))
const index = new CardIndex(read('card-index.json'))
const forge = read('forge.json') as ForgeRules
const { cards } = index
const problems: string[] = []

const partnersOf = new Map<number, Set<number>>()
for (const [a, b] of forge.pairs) {
  partnersOf.set(a, (partnersOf.get(a) ?? new Set()).add(b))
  partnersOf.set(b, (partnersOf.get(b) ?? new Set()).add(a))
}

// Add cards must offer the cards Forge accepts beside a commander, its second commanders among them, and no others.
const all = catalogCards(index)
const rows = new Map(cards.map((card, row) => [card.name, row]))
const everyColor = new Set('WUBRGC')
let settled = 0
/** What Add cards hides. Commanders with the same colors and lists hide the same cards. */
const hiddenBy = new Map<string, Set<string>>()
function hiddenFor(commander: CommanderColors): Set<string> {
  const key = JSON.stringify([
    [...commander.identity],
    [...commander.also],
    [...commander.partners],
  ])
  let hidden = hiddenBy.get(key)
  if (!hidden) {
    hidden = new Set(all.map(({ card }) => card.name))
    for (const { card } of matchingCards(all, {
      query: '',
      colors: everyColor,
      commander,
      deck: new Set(),
    })) {
      hidden.delete(card.name)
    }
    hiddenBy.set(key, hidden)
  }
  return hidden
}
for (const { commanders, cards: bits } of forge.allowed) {
  const allowed = Buffer.from(bits, 'base64')
  // Forge refuses every deck that a Background leads alone, so its colors decide here.
  const leadsAlone = allowed.length > 0
  for (const row of commanders) {
    const { name } = cards[row]!
    const commander = commanderColors([cards[row]!], index)
    if (!commander) {
      problems.push(`${name}: Add cards does not narrow by color`)
      continue
    }
    settled++
    const hidden = hiddenFor(commander)
    const wrong = { hides: [] as string[], 'wrongly offers': [] as string[] }
    for (const { card } of all) {
      const at = rows.get(card.name)!
      const colorsFit = leadsAlone
        ? !!(allowed[at >> 3]! & (1 << (at & 7)))
        : cards[at]!.colorIdentity!.every((color) => commander.identity.has(color))
      const legal = colorsFit || !!partnersOf.get(row)?.has(at)
      if (legal === hidden.has(card.name)) {
        wrong[legal ? 'hides' : 'wrongly offers'].push(card.name)
      }
    }
    for (const [does, names] of Object.entries(wrong)) {
      if (names.length) {
        const some = names.slice(0, 5).join(', ')
        problems.push(`${name}: Add cards ${does} ${names.length} cards, such as ${some}`)
      }
    }
  }
}

// The page and Forge must allow the same two commanders.
const leaders = cards.flatMap((card, row) =>
  card.canBeCommander ? [{ row, card: indexDraftCard(card) }] : [],
)
const pairs = new Set(forge.pairs.map((pair) => pair.join()))
let paired = 0
leaders.forEach((a, at) => {
  for (const b of leaders.slice(at + 1)) {
    const page = canPair(a.card, b.card)
    paired += Number(page)
    if (page !== pairs.has(`${a.row},${b.row}`)) {
      problems.push(
        `${a.card.name} and ${b.card.name}: ${page ? 'only the page' : 'only Forge'} pairs them`,
      )
    }
  }
})

console.log(
  `${settled} commanders and ${pairs.size} pairs compared with Forge, ${paired} on the page`,
)
if (!settled || !pairs.size || problems.length) {
  console.error(`${problems.length} differences\n${problems.slice(0, 50).join('\n')}`)
  process.exit(1)
}
