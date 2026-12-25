export type Box = { x: number; y: number; w: number; h: number }
export type Point = { x: number; y: number }

const STEP = 12
const MARGIN = 6

export function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

const grown = (b: Box): Box => ({
  x: b.x - MARGIN,
  y: b.y - MARGIN,
  w: b.w + 2 * MARGIN,
  h: b.h + 2 * MARGIN,
})

/** Whether a box still stands on nothing the board shows. */
export const isFree = (box: Box, taken: Box[]): boolean => !taken.some((t) => overlap(box, t))

/**
 * The top left corner nearest to `near` where a box of this size fits inside `area`. It never touches `keep`.
 * `avoid` is given up only when asked: then the least covered place wins.
 */
export function findPlace(
  size: { w: number; h: number },
  area: Box,
  near: Point,
  keep: Box[],
  avoid: Box[] = [],
): Point | null {
  const kept = keep.map(grown)
  let best: Point | null = null
  let score = Infinity
  const right = area.x + area.w - size.w
  const bottom = area.y + area.h - size.h
  for (let y = bottom; y >= area.y; y -= STEP) {
    for (let x = right; x >= area.x; x -= STEP) {
      const box = { x, y, ...size }
      const distance = Math.hypot(x - near.x, y - near.y)
      if (distance >= score || !isFree(box, kept)) {
        continue
      }
      // One covered pixel weighs as much as a pixel of distance: a card's worth outweighs any walk.
      const cost = distance + avoid.reduce((sum, b) => sum + overlap(box, b), 0)
      if (cost < score) {
        score = cost
        best = { x, y }
      }
    }
  }
  return best
}

// What the player reads or uses to answer. The letter never lies on these.
const DECISION =
  '#decision,#hand,#hand button,#choices,#assign,footer button,#under-hand button,#answers [data-surface],' +
  '#answers .casting,#stack,.possible,#game .seat'
// Everything else that occupies the table. He stands on these only while his letter is open and a decision needs his
// place on a full table.
const TABLE =
  '#game button,#game [data-id],.seat-info > *,.zone-piles,#plays > *,#keys,#graphics,#announcement,#preview[aria-hidden=false],' +
  '.creature-lane [data-instance-id],[data-table-notices] > *'

export type Taken = { decision: Box[]; table: Box[] }

/** The boxes in use on a board, measured from the board's own corner. */
export function takenOn(board: HTMLElement): Taken {
  const origin = board.getBoundingClientRect()
  const boxes = (elements: Iterable<Element>) => {
    const found: Box[] = []
    for (const element of elements) {
      const r = element.getBoundingClientRect()
      if (
        r.width > 0 &&
        r.height > 0 &&
        element.checkVisibility?.({ visibilityProperty: true }) !== false
      ) {
        found.push({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height })
      }
    }
    return found
  }
  // The board's own chrome: phases, options, puzzle text. Its layers that cover the whole board are not in the way.
  const chrome = Array.from(board.children).filter(
    (el) => !el.matches('.tabletop-surface,[data-familiar],[data-table-notices]'),
  )
  return {
    decision: boxes([...board.querySelectorAll(DECISION), ...chrome]),
    table: boxes(board.querySelectorAll(TABLE)),
  }
}
