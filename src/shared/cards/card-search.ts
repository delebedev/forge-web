/**
 * Card-name search compares letters and digits only, without case or diacritics, so
 * "ghalta, the immovable" finds "Ghalta the Immovable" and "lim dul" finds "Lim-Dûl".
 */
export function cardSearchKey(name: string): string {
  return name
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

/** True when [query] has no searchable characters or appears within [name] under the same comparison. */
export function matchesCardName(name: string, query: string): boolean {
  return cardSearchKey(name).includes(cardSearchKey(query))
}

/**
 * Edit distance between [a] and [b], or `limit + 1` once it must exceed [limit].
 * Adjacent transpositions count as one edit.
 */
export function boundedEditDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) {
    return limit + 1
  }
  let previous2: number[] = []
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let value = Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, previous2[j - 2]! + 1)
      }
      row.push(value)
      best = Math.min(best, value)
    }
    if (best > limit) {
      return limit + 1
    }
    previous2 = previous
    previous = row
  }
  return previous[b.length]!
}

/** Edits a typed name may differ by and still get a suggestion, by its searchable length. */
export function suggestionLimit(key: string): number {
  return key.length <= 4 ? 0 : key.length <= 8 ? 1 : key.length <= 16 ? 2 : 3
}
