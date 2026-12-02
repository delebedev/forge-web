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
  const over = limit + 1
  const width = b.length + 1
  if (rows[0]!.length < width) {
    rows = [0, 1, 2].map(() => new Int32Array(width * 2))
  }
  let [previous2, previous, row] = rows as [Int32Array, Int32Array, Int32Array]
  for (let j = 0; j < width; j++) {
    previous[j] = Math.min(j, over)
  }
  for (let i = 1; i <= a.length; i++) {
    // Cells further than [limit] from the diagonal always exceed it.
    const from = Math.max(1, i - limit)
    const to = Math.min(b.length, i + limit)
    row[0] = Math.min(i, over)
    if (from > 1) {
      row[from - 1] = over
    }
    let best = row[0]!
    const ai = a.charCodeAt(i - 1)
    for (let j = from; j <= to; j++) {
      const bj = b.charCodeAt(j - 1)
      let value = Math.min(
        previous[j]! + 1,
        row[j - 1]! + 1,
        previous[j - 1]! + (ai === bj ? 0 : 1),
      )
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === bj) {
        value = Math.min(value, previous2[j - 2]! + 1)
      }
      row[j] = Math.min(value, over)
      best = Math.min(best, row[j]!)
    }
    if (to < b.length) {
      row[to + 1] = over
    }
    if (best > limit) {
      return over
    }
    ;[previous2, previous, row] = [previous, row, previous2]
  }
  return previous[b.length]!
}

/** Reused dynamic-programming rows; suggestion search runs this once per catalog name. */
let rows: Int32Array[] = [0, 1, 2].map(() => new Int32Array(64))

/** Edits a typed name may differ by and still get a suggestion, by its searchable length. */
export function suggestionLimit(key: string): number {
  return key.length <= 4 ? 0 : key.length <= 8 ? 1 : key.length <= 16 ? 2 : 3
}
