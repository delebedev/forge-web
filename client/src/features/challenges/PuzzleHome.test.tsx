import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { RouterProvider } from '@shared/router'
import { browserChallenge, dailyBrowserChallengeId } from './browser-challenges'
import { PuzzleHome } from './PuzzleHome'

afterEach(() => {
  setSystemTime()
})

test('the daily puzzle shows the mission without revealing the hint', () => {
  setSystemTime(new Date('2026-12-30T12:00:00Z'))
  const puzzle = browserChallenge(dailyBrowserChallengeId())!
  const html = renderToStaticMarkup(
    <RouterProvider>
      <PuzzleHome />
    </RouterProvider>,
  )
  expect(html).toContain(puzzle.mission)
  expect(html).not.toContain(puzzle.objective)
})
