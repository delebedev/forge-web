import { GRANTED_KEYWORDS } from '../generated/granted-keywords'

/** The ability row a granted keyword arrives with under the pinned Leyline. */
export function grantedKeywordRow(name: string): number {
  for (const [row, keyword] of GRANTED_KEYWORDS) {
    if (keyword === name) {
      return row
    }
  }
  throw new Error(`Leyline grants no shared row for ${name}`)
}
