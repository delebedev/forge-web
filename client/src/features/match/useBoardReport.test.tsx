import { afterEach, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { greStore } from '@engine/runtime/gre-store'
import { feedbackForm } from '@shared/feedback'
import { useBoardReport } from './useBoardReport'

afterEach(feedbackForm.close)

test("a report from a table carries the match id of the player's board, guests included", () => {
  let report = () => {}
  function Board() {
    report = useBoardReport({ ...greStore.snapshot(), currentMatchId: 'browser-table-game' }, true)
    return null
  }
  renderToStaticMarkup(<Board />)
  report()
  expect(feedbackForm.snapshot()?.matchId).toBe('browser-table-game')
})
