import type { Moment } from '@engine/runtime/practice'

/** A spell makes a recognizable landmark. Earlier steps stay reachable with the move controls. */
export function timelineTurns(moments: Moment[]) {
  const turns: { start: number; focus: number }[] = []
  for (const [i, m] of moments.entries()) {
    const last = turns.at(-1)
    if (!last || moments[last.start]!.turn !== m.turn) {
      turns.push({ start: i, focus: i })
    } else if (
      (m.cast && !moments[last.focus]!.cast) ||
      (m.answer && !quiet(m) && (!moments[last.focus]!.answer || quiet(moments[last.focus]!))) ||
      (quiet(moments[last.focus]!) && !quiet(m))
    ) {
      last.focus = i
    }
  }
  return turns
}

export function quiet(m: Moment) {
  return (
    !!m.answer &&
    (m.action === 'Passed priority' ||
      m.action === 'Paid mana' ||
      m.action === 'Paid a cost' ||
      m.action.startsWith('Tapped '))
  )
}

/** Hide repeated steps only in highlights. The original positions remain addressable. */
export function highlight(moments: Moment[], index: number) {
  const m = moments[index]!
  if (quiet(m)) {
    return false
  }
  const prev = moments[index - 1]
  if (!prev || prev.turn !== m.turn) {
    return true
  }
  if (m.answer && prev.answer && prev.action === m.action && m.action.startsWith('Chose ')) {
    return false
  }
  if (prev.answer && m.eventId !== undefined) {
    if (prev.cast && m.action === 'You cast ' + prev.action.slice(5) + '.') {
      return false
    }
    if (
      prev.action.startsWith('Played ') &&
      m.action === 'You play ' + prev.action.slice(7) + '.'
    ) {
      return false
    }
  }
  return true
}

export function turnPreview(moments: Moment[], focus: number) {
  const move = moments[focus]!
  const events = moments.filter((m) => m.turn === move.turn && m.eventId !== undefined)
  const summary =
    events.length <= 3
      ? events
      : [events[0]!, events[Math.floor(events.length / 2)]!, events.at(-1)!]
  return { ...move, summary: summary.map((m) => m.action), total: events.length }
}

/** Explicit selections include passes. For events, prefer the last playable highlight. */
export function practiceStart(moments: Moment[], index: number) {
  let fallback: Moment | undefined
  for (let i = index; i >= 0; i--) {
    const move = moments[i]!
    if (!move.answer || move.reason) {
      continue
    }
    if (i === index || !quiet(move)) {
      return move
    }
    fallback ??= move
  }
  return fallback
}
