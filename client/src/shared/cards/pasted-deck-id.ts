const OFFSET = 0xcbf29ce484222325n
const PRIME = 0x100000001b3n

/**
 * A pasted list's id: a hash of its cards, so the same list has the same id in any order and the
 * id never carries the deck's name. `track` sends only `pasted`: the hash would lead to the stored
 * game with these cards.
 */
export function pastedDeckId(list: string): string {
  let section = ''
  const rows: string[] = []
  for (const line of list.split(/\r?\n/).map((text) => text.trim())) {
    if (line.startsWith('[')) {
      section = line
    } else if (line) {
      rows.push(`${section}${line}`)
    }
  }
  let hash = OFFSET
  for (const byte of new TextEncoder().encode(rows.sort().join('\n'))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * PRIME)
  }
  return `pasted:${hash.toString(16).padStart(16, '0')}`
}

/** Decks and games stored before 26 December 2026 have the pasted deck's name in their id. */
export const hasPastedName = (id: string): boolean => /^pasted:(?![0-9a-f]{16}$)/.test(id)

export const withoutPastedName = (id: string, list: string): string =>
  hasPastedName(id) ? pastedDeckId(list) : id
