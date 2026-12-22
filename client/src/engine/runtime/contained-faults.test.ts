import { expect, test } from 'bun:test'
import { ContainedFaultReporter, CONTAINED_FAULT_MESSAGE } from './contained-faults'

test('a contained fault reports once per card per match, with the card as a tag', () => {
  const reports: unknown[][] = []
  const reporter = new ContainedFaultReporter((...args) => void reports.push(args))
  const fault = {
    card: 'Centaur Courser',
    listing: 'activated abilities',
    exceptionClass: 'java.lang.IllegalStateException',
    message: 'not sent',
    matchId: 'm1',
  }
  reporter.receive(fault)
  reporter.receive(fault)
  reporter.receive({ ...fault, listing: 'castable abilities' })
  reporter.receive({ ...fault, card: 'Giant Growth' })
  reporter.receive({ ...fault, card: 'y'.repeat(300), matchId: 'm3' })
  reporter.receive({ ...fault, matchId: 'm2' })
  reporter.receive({ listing: 'no card' })

  expect(reports.map((args) => (args[2] as Record<string, string>)['card'])).toEqual([
    'Centaur Courser',
    'Giant Growth',
    'y'.repeat(200),
    'Centaur Courser',
  ])
  expect(reports[0]?.[1]).toBe(CONTAINED_FAULT_MESSAGE)
  expect(reports[0]?.[2]).toEqual({
    failure_category: 'contained-fault',
    card: 'Centaur Courser',
    listing: 'activated abilities',
    exception_class: 'java.lang.IllegalStateException',
    match_id: 'm1',
  })
})
