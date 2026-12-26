/**
 * Recovery for decklist names the engine could not resolve: the closest catalog card
 * to use instead, and edits to the pasted text that take it or leave the line out.
 */

import type { CardIndex } from './card-index'

const NOT_FOUND = /^Card not found: (.+)$/
const REBALANCED = /^A-(?=\S)/i
// What may precede the name on a card line: an `SB:` prefix, a leading tag, the
// quantity (`4`, `4x`, `2,` or `"2",`), a bracketed printing and an opening quote.
const NAME_START =
  /^(?:SB:\s*)?(?:\[[^[\]]*\]\s+)?(?:"?\d+"?(?:x\s+|\s*,\s*"?|\s+))?(?:\[[^[\]]*\]\s+)?["“„]?/i
// What may follow the name: printing, tag, marker, CSV, Forge `.dck` and comment syntax.
const AFTER_NAME = new Set(['', ' ', '"', '”', ',', '(', '[', '*', '^', '|', '#'])
const SPACES = /[\p{Zs}\t]+/gu

/** Distinct names from the engine's `Card not found` errors, in order. */
export function unresolvedCardNames(errors: string[]): string[] {
  return [...new Set(errors.flatMap((error) => NOT_FOUND.exec(error)?.[1] ?? []))]
}

/** The card an unresolved name most likely means, or null. */
export function suggestedName(index: CardIndex, name: string): string | null {
  if (REBALANCED.test(name)) {
    const base = name.replace(REBALANCED, '')
    return index.card(base)?.name ?? index.closestName(base)
  }
  return index.closestName(name)
}

function normalizeLine(line: string): string {
  return line.replace(SPACES, ' ')
}

/** Offset of [name] when it is the card name [line] lists, or -1. */
function nameOffset(line: string, name: string): number {
  const at = NAME_START.exec(line)![0].length
  return line.startsWith(name, at) && AFTER_NAME.has(line.charAt(at + name.length)) ? at : -1
}

/** The name a card line lists, without its quantity and printing decorations. */
export function listedName(line: string): string {
  const normalized = normalizeLine(line).trim()
  const rest = normalized.slice(NAME_START.exec(normalized)![0].length)
  // A CSV row's name field ends at its closing quote, or unquoted at the next comma.
  const csv = /^"?\d+"?\s*,\s*("?)/.exec(normalized)
  const name = csv ? rest.split(csv[1] ? '"' : ',', 1)[0]! : rest
  return name.split(/[([*^|#]/, 1)[0]!.trim()
}

/** Rewrites every line that names [from] to name [to] instead, keeping its quantity and decorations. */
export function replaceCardName(text: string, from: string, to: string): string {
  return text
    .split('\n')
    .map((line) => {
      const normalized = normalizeLine(line).trim()
      const at = nameOffset(normalized, from)
      return at < 0 ? line : normalized.slice(0, at) + to + normalized.slice(at + from.length)
    })
    .join('\n')
}

/** Cards on the lines of [text] that name one of [names]; a line without a quantity is one. */
export function namedCopies(text: string, names: string[]): number {
  return text.split('\n').reduce((total, raw) => {
    const line = normalizeLine(raw).trim()
    const at = Math.max(...names.map((name) => nameOffset(line, name)))
    if (at < 0) {
      return total
    }
    const quantity = /\d+/.exec(line.slice(0, at).replace(/\[[^\]]*\]/g, ''))
    return total + Number(quantity?.[0] ?? 1)
  }, 0)
}

/** Drops every line that names one of [names]. */
export function removeCardLines(text: string, names: string[]): string {
  return text
    .split('\n')
    .filter((line) => !names.some((name) => nameOffset(normalizeLine(line).trim(), name) >= 0))
    .join('\n')
}
