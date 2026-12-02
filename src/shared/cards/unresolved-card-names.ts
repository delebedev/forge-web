/**
 * Recovery for decklist names the engine could not resolve: the closest catalog card
 * to offer instead, a bounded kind for telemetry, and edits to the pasted text that
 * accept a suggestion or leave the line out.
 */

import type { CardIndex } from './card-index'

/**
 * Bounded reasons a name stayed unresolved. Telemetry reports these counts, never the
 * names. `alchemy_prefix` is an Arena rebalanced name (`A-`) the catalog lacks,
 * `close_match` has a suggestion, `non_ascii` has neither and contains a letter
 * outside ASCII, and `other` is everything else.
 */
export const UNRESOLVED_NAME_KINDS = [
  'alchemy_prefix',
  'close_match',
  'non_ascii',
  'other',
] as const

export type UnresolvedNameKind = (typeof UNRESOLVED_NAME_KINDS)[number]

export type UnresolvedName = {
  name: string
  suggestion: string | null
  kind: UnresolvedNameKind
}

const NOT_FOUND = /^Card not found: (.+)$/
const REBALANCED = /^A-(?=\S)/i
// Characters that may border a name in an exported line: quotes, list and CSV
// punctuation before it; printing, tag, marker and comment syntax after it.
const BEFORE_NAME = new Set(['', ' ', '"', '“', '„', ',', ']', ':'])
const AFTER_NAME = new Set(['', ' ', '"', '”', ',', '(', '[', '*', '^', '|', '#'])
const SPACES = /[\p{Zs}\t]+/gu

/** Distinct names from the engine's `Card not found` errors, in order. */
export function unresolvedCardNames(errors: string[]): string[] {
  return [...new Set(errors.flatMap((error) => NOT_FOUND.exec(error)?.[1] ?? []))]
}

/** The suggestion and telemetry kind for one unresolved name. */
export function describeUnresolvedName(index: CardIndex, name: string): UnresolvedName {
  if (REBALANCED.test(name)) {
    const base = name.replace(REBALANCED, '')
    return {
      name,
      suggestion: index.card(base)?.name ?? index.closestName(base),
      kind: 'alchemy_prefix',
    }
  }
  const suggestion = index.closestName(name)
  if (suggestion) {
    return { name, suggestion, kind: 'close_match' }
  }
  // eslint-disable-next-line no-control-regex
  return { name, suggestion: null, kind: /[^\u0000-\u007f]/.test(name) ? 'non_ascii' : 'other' }
}

export function unresolvedNameKinds(
  names: UnresolvedName[],
): Partial<Record<UnresolvedNameKind, number>> {
  const counts: Partial<Record<UnresolvedNameKind, number>> = {}
  for (const { kind } of names) {
    counts[kind] = (counts[kind] ?? 0) + 1
  }
  return counts
}

function normalizeLine(line: string): string {
  return line.replace(SPACES, ' ')
}

/** Start of each place [name] stands as a whole card name in [line]. */
function nameOffsets(line: string, name: string): number[] {
  const offsets: number[] = []
  for (let at = line.indexOf(name); at >= 0; at = line.indexOf(name, at + 1)) {
    const before = line.charAt(at - 1)
    const after = line.charAt(at + name.length)
    if (BEFORE_NAME.has(before) && AFTER_NAME.has(after)) {
      offsets.push(at)
    }
  }
  return offsets
}

/** True when some line of [text] names [name]. */
export function decklistNames(text: string, name: string): boolean {
  return text.split('\n').some((line) => nameOffsets(normalizeLine(line), name).length > 0)
}

/** Rewrites every line that names [from] to name [to] instead, keeping its quantity and decorations. */
export function replaceCardName(text: string, from: string, to: string): string {
  return text
    .split('\n')
    .map((line) => {
      const normalized = normalizeLine(line)
      const at = nameOffsets(normalized, from)[0]
      return at === undefined
        ? line
        : normalized.slice(0, at) + to + normalized.slice(at + from.length)
    })
    .join('\n')
}

/** Drops every line that names one of [names]. */
export function removeCardLines(text: string, names: string[]): string {
  return text
    .split('\n')
    .filter((line) => !names.some((name) => nameOffsets(normalizeLine(line), name).length > 0))
    .join('\n')
}
