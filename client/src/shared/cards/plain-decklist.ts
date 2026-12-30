/**
 * Reads ordinary decklists in the page, so that a paste opens without the engine. It repeats a
 * small part of Leyline's `parseDecklist`; plain-decklists.json keeps the two in agreement. Any
 * other list is the engine's to read, whole and as it was pasted.
 */
import type { Printing } from '@contract/wire-schemas'
import type { CardIndex, IndexedCard } from './card-index'

/** Why a list is left to the engine. The first that applies, never any of the text. */
export type HandOver =
  'size' | 'layout' | 'companion' | 'blank_line' | 'no_cards' | 'unknown_name' | 'shared_name'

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
/** Marks of tags, labels, foils, comments and Forge `.dck` fields, or a quote around the name. */
const DECORATION = /[[\]^*#|]|^["“”„]/
const CLOSING_QUOTE = /["“”„]$/
const CARD = /^([1-9]\d{0,3})x? (.+)$/i
const PRINTING = /\s*\(([A-Za-z0-9]+)\)\s*([^\s()]*)$/
/** With a comma, the engine may take such a deck name for the header of a CSV export. */
const CSV_COLUMN = /,.*\b(?:count|quantity|qty|amount)\b/i

function plainRows(text: string): Record<Section, InputRow[]> | HandOver {
  if (text.length > MAX_LENGTH) {
    return 'size'
  }
  const rows: Record<Section, InputRow[]> = { mainboard: [], sideboard: [], commandZone: [] }
  let section: Section = 'mainboard'
  let cardsInSection = 0
  let about = false
  let headed = false
  let broken = false
  let position = 0
  for (const raw of text.trim().split(/\r\n?|\n/)) {
    const line = raw.replace(INVISIBLE, '').replace(SPACES, ' ').trim()
    const header = HEADER.exec(line)?.[1]!.toLowerCase()
    if (header === 'companion') {
      return 'companion'
    }
    if (!line) {
      broken = true
      // A commander block holds only its own cards; what follows it is the main deck.
      if (section === 'commandZone' && cardsInSection) {
        section = 'mainboard'
        cardsInSection = 0
      }
    } else if (header) {
      headed = true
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
      const name = written?.replace(PRINTING, '').trim()
      if (!name || DECORATION.test(written!) || CLOSING_QUOTE.test(name)) {
        return 'layout'
      }
      const match = PRINTING.exec(written!)
      const printing = match?.[2]
        ? { setCode: match[1].toUpperCase(), collectorNumber: match[2] }
        : undefined
      rows[section].push({ card: name, quantity: Number(quantity), line: position++, printing })
      cardsInSection++
    }
  }
  if (broken && !headed) {
    // An MTGO sideboard can start here.
    return 'blank_line'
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
