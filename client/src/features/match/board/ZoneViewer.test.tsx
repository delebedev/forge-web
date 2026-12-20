import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardView } from '@engine/state/gre-view-types'
import { ZoneViewer } from './ZoneViewer'

function exile(cards: CardView[]) {
  return renderToStaticMarkup(
    <ZoneViewer zone={{ title: 'Exile', cards }} onClose={() => {}} onHover={() => {}} />,
  )
}

const forest: CardView = {
  instanceId: 1,
  grpId: 10,
  name: 'Forest',
  typeLine: 'Basic Land',
  manaCost: '',
  powerToughness: '',
  imageUrl: '',
  faceDown: false,
  controllerSeatId: 1,
  tapped: false,
  attacking: false,
  playableLand: false,
  playableSpell: false,
  playableActivation: false,
}

test('one permission explains a card without offering a play', () => {
  const html = exile([{ ...forest, exileLinks: [{ kind: 'permission' }] }])
  expect(html).toContain('1 card<')
  expect(html).toContain('Play permission')
  expect(html).not.toContain('data-action-type')
})

test('cards can remain in exile without a permission', () => {
  const html = exile([forest, { ...forest, instanceId: 2 }])
  expect(html).toContain('2 cards<')
  expect(html).not.toContain('Play permission')
})
