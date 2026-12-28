import { expect, it } from 'bun:test'
import type { Moment } from '@engine/runtime/practice'
import { timelineTurns, highlight, turnPreview, practiceStart } from './timeline-turns'

it('lands on the first spell without dropping setup choices or watch-only turns', () => {
  const move: Moment = {
    kind: 'event',
    turn: 1,
    owner: 'You',
    frame: 2,
    action: 'Played a land',
    answer: 3,
  }
  const spell = {
    ...move,
    kind: 'Cast' as const,
    grpId: 42,
    action: 'Cast Giada',
    frame: 3,
    answer: 5,
  }
  const stops = [
    move,
    spell,
    { ...spell, frame: 4, answer: 7 },
    { ...move, turn: 2, frame: 5, owner: 'Krenko', answer: undefined },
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
    answer: 1,
    kind: 'Cast' as const,
    grpId: 42,
    action: 'Cast Shock',
  }
  const moments = [
    cast,
    { ...cast, frame: 4, answer: undefined, eventId: 0, action: 'You cast Shock.' },
    {
      ...cast,
      frame: 5,
      answer: undefined,
      kind: 'event' as const,
      eventId: 1,
      action: 'Shock resolves.',
    },
  ]
  expect(moments.map((_, i) => highlight(moments, i))).toEqual([true, false, true])
  expect(turnPreview(moments, 0).summary).toEqual(['You cast Shock.', 'Shock resolves.'])
})

it('opens the last playable choice directly without using future decisions', () => {
  const event: Moment = {
    frame: 1,
    kind: 'event',
    turn: 1,
    owner: 'Opponent',
    action: 'Opponent plays Island.',
  }
  const cast = { ...event, turn: 2, frame: 2, answer: 3, action: 'Cast Shock' }
  const pass = { ...cast, frame: 3, answer: 4, kind: 'quiet' as const, action: 'Passed priority' }
  const moments = [
    event,
    cast,
    pass,
    { ...event, turn: 3, frame: 4 },
    { ...cast, answer: 6, reason: 'Unavailable' },
  ]
  expect(practiceStart(moments, 0)).toBeUndefined()
  expect(practiceStart(moments, 1)).toBe(cast)
  expect(practiceStart(moments, 2)).toBe(pass)
  expect(practiceStart(moments, 3)).toBe(cast)
  expect(practiceStart(moments, 4)).toBe(cast)
  expect(practiceStart([pass, event], 1)).toBe(pass)
})
