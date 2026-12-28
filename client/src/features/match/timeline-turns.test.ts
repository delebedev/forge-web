import { expect, it } from 'bun:test'
import type { Moment } from '@engine/runtime/practice'
import { timelineTurns, highlight, turnPreview } from './timeline-turns'

it('lands on the first spell without dropping setup choices or watch-only turns', () => {
  const move: Moment = {
    turn: 1,
    seat: 1,
    owner: 'You',
    frame: 2,
    phase: 'First main',
    action: 'Played a land',
    answer: 3,
  }
  const spell = { ...move, cast: true, action: 'Cast Giada', frame: 3, answer: 5 }
  const stops = [
    move,
    spell,
    { ...spell, frame: 4, answer: 7 },
    { ...move, turn: 2, frame: 5, seat: 2, owner: 'Krenko', answer: undefined },
    { ...move, turn: 3, frame: 6 },
  ]
  expect(timelineTurns(stops)).toEqual([
    { start: 0, focus: 1 },
    { start: 3, focus: 3 },
    { start: 4, focus: 4 },
  ])
})

it('keeps the cast as a choice and consolidates its matching log event in highlights', () => {
  const cast: Moment = {
    frame: 3,
    turn: 2,
    owner: 'You',
    seat: 1,
    phase: 'Main',
    answer: 1,
    cast: true,
    action: 'Cast Shock',
  }
  const moments = [
    cast,
    { ...cast, frame: 4, answer: undefined, cast: false, eventId: 0, action: 'You cast Shock.' },
    { ...cast, frame: 5, answer: undefined, cast: false, eventId: 1, action: 'Shock resolves.' },
  ]
  expect(moments.map((_, i) => highlight(moments, i))).toEqual([true, false, true])
  expect(turnPreview(moments, 0).summary).toEqual(['You cast Shock.', 'Shock resolves.'])
})
