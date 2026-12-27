/** Turns a pasted deck list into a deck, fixing what it can and leaving the rest to the player. */
import { loadCardIndex } from '@shared/cards/card-index'
import { pastedLinkHost } from '@shared/cards/decklist-dialect'
import { parseDecklist, type DecklistChecker } from '@shared/cards/parse-decklist'
import {
  listedName,
  namedCopies,
  removeCardLines,
  replaceCardName,
  suggestedName,
  unresolvedCardNames,
} from '@shared/cards/unresolved-card-names'
import { hydratedCard, importedContent, type DeckContent } from './deck-value'
import { lead, mainCount, DECK_SIZES, deckKind } from './deck-changes'
import { deckProblems } from './deck-problems'
import type { SpellingFix } from './AddCards'

export const NOT_A_LIST = 'That does not look like a deck list.'

/** Why a paste did not open, in player copy, with what the engine said about it. */
export class ListRefused extends Error {
  readonly errors: string[]
  constructor(message = NOT_A_LIST, errors: string[] = []) {
    super(message)
    this.errors = errors
  }
}

export async function readList(input: string, format?: string, checker?: DecklistChecker) {
  let text = input.trim()
  if (pastedLinkHost(text)) {
    throw new ListRefused('That is a link. On that site, copy the deck as text and paste it here.')
  }
  if (!text) {
    throw new ListRefused(NOT_A_LIST)
  }
  const index = await loadCardIndex()
  const fixed: SpellingFix[] = []
  const missing: DeckContent['cards'] = []
  let result = await parseDecklist(text, checker, format)
  for (let pass = 0; !result.ok && pass < 4; pass++) {
    const previous = text
    for (const error of result.errors) {
      const line =
        /^(?:Unrecognized line|Invalid quantity on line|Missing card name on line): (.+)$/.exec(
          error,
        )?.[1]
      if (line && text.split('\n').some((raw) => raw.trim() === line)) {
        missing.push(hydratedCard({ cardName: line, quantity: 1 }))
        text = text
          .split('\n')
          .filter((raw) => raw.trim() !== line)
          .join('\n')
      }
    }
    const names = unresolvedCardNames(result.errors)
    for (const was of new Set(names)) {
      const quantity = namedCopies(text, [was])
      if (!quantity) {
        continue
      }
      const name = suggestedName(index, was)
      if (name) {
        text = replaceCardName(text, was, name)
        fixed.push({ was, name })
      } else {
        missing.push(hydratedCard({ cardName: was, quantity }))
        text = removeCardLines(text, [was])
      }
    }
    if (!text.trim() || text === previous) {
      break
    }
    result = await parseDecklist(text, checker, format)
  }
  if (!result.ok && result.errors[0]?.startsWith('Could not')) {
    throw new ListRefused(result.errors[0], result.errors)
  }
  if (!result.ok || !(result.deck.mainboard.length || result.deck.commandZone.length)) {
    throw new ListRefused(NOT_A_LIST, result.ok ? [] : result.errors)
  }
  let deck = importedContent(
    'Imported deck',
    result.deck,
    format === 'Limited' ? 'Limited' : 'Timeless',
  )
  deck.cards.push(...missing)
  const count = deck.cards.reduce((n, c) => n + c.quantity, 0)
  const legends = deck.cards.filter((c) => index.card(c.name)?.canBeCommander)
  const first = listedName(input.trim().split('\n')[0]!)
  const leader = legends.find(
    (c) => index.isCalled(c.name, first) || fixed.some((f) => f.was === first && f.name === c.name),
  )
  if (
    deck.commandZone.length ||
    (format ? format === 'Commander' : count >= 90 || /^commander\s*$/im.test(input))
  ) {
    deck.format = 'Commander'
    const candidate = leader ?? (legends.length === 1 ? legends[0] : undefined)
    if (!deck.commandZone.length && candidate) {
      deck = lead(deck, candidate)
    }
    deck.name = deck.commandZone[0]?.name ?? 'Imported Commander deck'
  }
  const problems = deckProblems(deck, [], index)
  const startsOpen = !!(
    fixed.length ||
    problems.count ||
    problems.partners.length ||
    mainCount(deck) < DECK_SIZES[deckKind(deck)]
  )
  return { deck, fixed, startsOpen, leftOut: missing.length }
}
