import type { Moment } from '@engine/runtime/practice'

/** A spell makes a recognizable landmark. Earlier steps stay reachable with the move controls. */
export function timelineTurns(moments: Moment[]) {
  const turns: { start: number; focus: number }[] = []
  for (const [i, m] of moments.entries()) {
    const last = turns.at(-1)
    if (!last || moments[last.start]!.turn !== m.turn) {
      turns.push({ start: i, focus: i })
    } else if (m.cast && !moments[last.focus]!.cast) {
      last.focus = i
    }
  }
  return turns
}
