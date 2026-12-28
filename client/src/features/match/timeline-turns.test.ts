import { expect, it } from 'bun:test'
import type { Moment } from '@engine/runtime/practice'
import { timelineTurns } from './timeline-turns'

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
