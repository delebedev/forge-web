import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { UNPAYABLE_COST_NOTICE } from '@engine/runtime/action-notice'
import { ActionButton } from './ActionButton'

const dock = (notice?: string | null) =>
  renderToStaticMarkup(
    <ActionButton
      canPass
      interactive
      gameOver={false}
      stackSize={0}
      onPass={() => {}}
      notice={notice}
    />,
  )

test('the unpaid-cost notice renders in the dock status region', () => {
  const status = dock(UNPAYABLE_COST_NOTICE).match(/<p[^>]*role="status"[^>]*>([^<]*)<\/p>/)
  expect(status?.[1]?.replace('&#x27;', "'")).toBe(UNPAYABLE_COST_NOTICE)
})

test('the status region stays mounted and empty without a notice', () => {
  expect(dock(null)).toMatch(/<p[^>]*role="status"[^>]*><\/p>/)
})
