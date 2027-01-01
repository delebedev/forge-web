import { expect, test } from 'bun:test'
import { GATES, type Gate } from './feature-gates.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_DAYS = 90

/** What is wrong with each gate on `today`. */
function faults(gates: Record<string, Gate>, today: string): string[] {
  const latest = new Date(Date.parse(today) + MAX_DAYS * DAY_MS).toISOString().slice(0, 10)
  return Object.entries(gates).flatMap(([name, { removeBy }]) => [
    ...(/^[a-z][a-z0-9_]{0,39}$/.test(name) ? [] : [`${name}: not a valid name`]),
    ...(/^\d{4}-\d\d-\d\d$/.test(removeBy) && !Number.isNaN(Date.parse(removeBy))
      ? []
      : [`${name}: removeBy is not a date`]),
    ...(removeBy < today ? [`${name}: remove it, or move removeBy (docs/feature-gates.md)`] : []),
    ...(removeBy > latest ? [`${name}: removeBy is more than ${MAX_DAYS} days ahead`] : []),
  ])
}

const gate = (removeBy: string): Gate => ({ owner: 'somebody', removeBy })

test('a gate goes by its date, which is at most 90 days ahead', () => {
  const on = (removeBy: string, today = '2027-01-10') => faults({ example: gate(removeBy) }, today)
  expect(on('2027-01-10')).toEqual([])
  expect(on('2027-04-10')).toEqual([])
  expect(on('2027-01-09')).toEqual(['example: remove it, or move removeBy (docs/feature-gates.md)'])
  expect(on('2027-04-11')).toEqual(['example: removeBy is more than 90 days ahead'])
  expect(on('2027-1-9')).toContain('example: removeBy is not a date')
  expect(faults({ 'New-Landing': gate('2027-01-10') }, '2027-01-10')).toHaveLength(1)
})

// A release needs a green run on its commit of main, and a day that passes must not stop one.
test.skipIf(!['pull_request', undefined].includes(process.env['GITHUB_EVENT_NAME']))(
  'no gate in the code is past its date',
  () => expect(faults(GATES, new Date().toISOString().slice(0, 10))).toEqual([]),
)
