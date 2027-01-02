import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { RouterProvider } from '@shared/router'
import { PuzzleLibrary } from './PuzzleHome'

test('the daily puzzle shows the mission without revealing the hint', () => {
  const puzzle = {
    id: 'new-daily',
    name: 'A new daily',
    mission: 'Win this turn',
    cover: 'Mountain',
    theme: 'Practice',
    difficulty: 'Easy',
    objective: 'Secret plan',
  }
  const html = renderToStaticMarkup(
    <RouterProvider>
      <PuzzleLibrary
        catalog={{
          date: '2027-01-02',
          asOf: '2027-01-02T00:00:00.000Z',
          dailyId: puzzle.id,
          puzzles: [puzzle],
        }}
      />
    </RouterProvider>,
  )
  expect(html).toContain(puzzle.mission)
  expect(html).toContain('Play daily puzzle')
  expect(html).toContain('All puzzles')
  expect(html).toContain(`href="/challenge/${puzzle.id}"`)
  expect(html).not.toContain(puzzle.objective)
})

test('an empty catalog tells the player no puzzles are published', () => {
  const html = renderToStaticMarkup(
    <RouterProvider>
      <PuzzleLibrary
        catalog={{
          date: '2027-01-02',
          asOf: '2027-01-02T00:00:00.000Z',
          dailyId: null,
          puzzles: [],
        }}
      />
    </RouterProvider>,
  )
  expect(html).toContain('No puzzles have been published yet.')
  expect(html).not.toContain('Play daily puzzle')
})
