/**
 * Reads ordinary decklists in the page, so that a paste opens without the engine. It repeats a
 * small part of Leyline's `parseDecklist`; plain-decklists.json keeps the two in agreement. Any
 * other list is the engine's to read, whole and as it was pasted.
 */
import type { Printing } from '@contract/wire-schemas'
import type { CardIndex, IndexedCard } from './card-index'

/** Why a list is left to the engine. The first that applies, never any of the text. */
export type HandOver = 'size' | 'layout' | 'companion' | 'no_cards' | 'unknown_name' | 'shared_name'

type Section = 'mainboard' | 'sideboard' | 'commandZone'
type Row<Card> = { card: Card; quantity: number; printing?: Printing }
type InputRow = Row<string> & { line: number }
export type PlainDeck = Record<Section, Row<IndexedCard>[]>

/** The engine refuses a longer text. */
const MAX_LENGTH = 20_000
const INVISIBLE = /\uFEFF|\u200B|\u200C|\u200D|\u2060/g
const SPACES = /[\p{Zs}\t]+/gu
const HEADER = /^(deck|sideboard|commander|companion|about):?$/i
const SECTIONS: Partial<Record<string, Section>> = {
  deck: 'mainboard',
  sideboard: 'sideboard',
  commander: 'commandZone',
}
/** What an export writes after a card: a `[Category]`, a `^label^`, or a foil or commander mark. */
const MARK = /\s*(?:\[([^[\]^]*)\]|\^[^[\]^]*\^|\*(?:[FE]|(CMDR))\*)$/i
/** The categories that place their card. The engine only drops any other, `Mainboard` included. */
const PLACES = new Map<string, Section | 'companion' | 'maybeboard'>([
  ['side', 'sideboard'],
  ['sideboard', 'sideboard'],
  ['commander', 'commandZone'],
  ['commanders', 'commandZone'],
  ['companion', 'companion'],
  ['companions', 'companion'],
  ['maybeboard', 'maybeboard'],
])
/** Any other mark, a comment or a Forge `.dck` field, or a quote around the name. */
const DECORATION = /[[\]^*#|]|^["“”„]/
const CLOSING_QUOTE = /["“”„]$/
const CARD = /^([1-9]\d{0,3})x? (.+)$/i
const PRINTING = /\s*\(([A-Za-z0-9]+)\)\s*([^\s()]*)$/
/** With a comma, the engine may take such a deck name for the header of a CSV export. */
const CSV_COLUMN = /,.*\b(?:count|quantity|qty|amount)\b/i
/** An MTGO export has no headers: at least 60 cards, a blank line, at most 15 sideboard cards. */
const MTGO_MIN_MAIN = 60
const MTGO_MAX_SIDEBOARD = 15

/** Takes the marks off the end of a card line, and says where they place it: the last one decides. */
function readMarks(written: string) {
  let card = written
  const categories: string[] = []
  for (let mark = MARK.exec(card); mark; mark = MARK.exec(card)) {
    categories.push(...(mark[2] ? 'commander' : (mark[1] ?? '')).split(','))
    card = card.slice(0, mark.index)
  }
  const place = categories
    .map((category) =>
      PLACES.get(
        category
          .replace(/\{[^}]*\}/g, '')
          .trim()
          .toLowerCase(),
      ),
    )
    .find((found) => found)
  return { card, place }
}

const copies = (rows: Row<string>[]) => rows.reduce((sum, { quantity }) => sum + quantity, 0)

function plainRows(text: string): Record<Section, InputRow[]> | HandOver {
  if (text.length > MAX_LENGTH) {
    return 'size'
  }
  const rows: Record<Section, InputRow[]> = { mainboard: [], sideboard: [], commandZone: [] }
  let section: Section = 'mainboard'
  let cardsInSection = 0
  let about = false
  let position = 0
  // A header or a mark that places a card: blank lines then say nothing about the sideboard.
  let sectioned = false
  let blank = false
  /** The main-deck rows that follow a blank line. */
  const breaks: number[] = []
  for (const raw of text.trim().split(/\r\n?|\n/)) {
    const line = raw.replace(INVISIBLE, '').replace(SPACES, ' ').trim()
    const header = HEADER.exec(line)?.[1]!.toLowerCase()
    if (header === 'companion') {
      return 'companion'
    }
    if (!line) {
      blank = true
      // A commander block holds only its own cards; what follows it is the main deck.
      if (section === 'commandZone' && cardsInSection) {
        section = 'mainboard'
        cardsInSection = 0
      }
    } else if (header) {
      sectioned = true
      about = header === 'about'
      if (!about) {
        section = SECTIONS[header]!
        cardsInSection = 0
      }
    } else if (about) {
      if (!/^Name \S/.test(line) || CSV_COLUMN.test(line)) {
        return 'layout'
      }
    } else {
      const [, quantity, written] = CARD.exec(line) ?? []
      const { card, place } = readMarks(written ?? '')
      const name = card.replace(PRINTING, '').trim()
      if (!name || DECORATION.test(card) || CLOSING_QUOTE.test(name)) {
        return 'layout'
      }
      if (place === 'companion') {
        return 'companion'
      }
      sectioned ||= !!place
      if (place === 'maybeboard') {
        continue
      }
      if (blank && rows.mainboard.length) {
        breaks.push(rows.mainboard.length)
      }
      blank = false
      const [, set, number] = PRINTING.exec(card) ?? []
      const printing = number ? { setCode: set!.toUpperCase(), collectorNumber: number } : undefined
      rows[place ?? section].push({
        card: name,
        quantity: Number(quantity),
        line: position++,
        printing,
      })
      cardsInSection++
    }
  }
  if (!sectioned && breaks.length === 1) {
    const sideboard = rows.mainboard.slice(breaks[0])
    const mainboard = rows.mainboard.slice(0, breaks[0])
    if (copies(mainboard) >= MTGO_MIN_MAIN && copies(sideboard) <= MTGO_MAX_SIDEBOARD) {
      return { mainboard, sideboard, commandZone: [] }
    }
  }
  return Object.values(rows).some((cards) => cards.length) ? rows : 'no_cards'
}

/** The deck a plain list describes, or why the engine has to read it. */
export function readPlainDecklist(
  text: string,
  index: CardIndex,
  hasPrinting?: (name: string, p: Printing) => boolean,
): PlainDeck | HandOver {
  const rows = plainRows(text)
  if (typeof rows === 'string') {
    return rows
  }
  let problem: HandOver | undefined
  const selected = new Map<string, { line: number; printing: Printing }>()
  const found = (cards: InputRow[]) =>
    cards.flatMap(({ card: name, quantity, printing, line }) => {
      const card = index.named(name)
      if (typeof card === 'string') {
        problem ??= card
        return []
      }
      if (
        printing &&
        line < (selected.get(card.name)?.line ?? Infinity) &&
        hasPrinting?.(card.name, printing)
      ) {
        selected.set(card.name, { line, printing })
      }
      return [{ card, quantity }]
    })
  const deck: PlainDeck = {
    mainboard: found(rows.mainboard),
    sideboard: found(rows.sideboard),
    commandZone: found(rows.commandZone),
  }
  for (const row of Object.values(deck).flat()) {
    const choice = selected.get(row.card.name)
    if (choice) {
      row.printing = choice.printing
    }
  }
  return problem ?? deck
}
