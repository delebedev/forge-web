import { expect, test } from 'bun:test'
import { card } from './cards'
import { layoutRow } from './layout'
import { createFixture } from '../catalogue/fixture-builder'

const settings = { wide: true, handScale: 1, cardScale: 1, spread: 0.5 }
const lane = { left: 0, top: 0, x: 0, y: 0, width: 900, height: 160, right: 900 } as DOMRect

function strip(classes: string[], settingsForRow = settings) {
  const view = createFixture().card('Grizzly Bears', { pt: '2/2' })
  const items = ['attachment', 'creature'].map((piece, i) => ({
    dataset: { piece, id: String(i) } as Record<string, string>,
    matches: (selector: string) => classes.some((name) => selector.split(',').includes('.' + name)),
    closest: () => null,
  }))
  const row = {
    querySelectorAll: () => items,
    classList: { contains: () => false },
    toggleAttribute: () => false,
  } as unknown as HTMLElement
  const [attachment, host] = layoutRow(row, lane, () => card(view), settingsForRow, 0)
  return { share: (host!.base.x - attachment!.base.x) / host!.base.w, attachment: attachment! }
}

test('an attachment gives up lane width at rest and gets it back while it can be used', () => {
  const rest = strip([]).share
  const usable = strip(['possible']).share
  const chosen = strip(['selected']).share
  expect(rest).toBeGreaterThan(0)
  expect(usable).toBeGreaterThan(rest)
  expect(chosen).toBeGreaterThan(usable)
  expect(strip([], { ...settings, wide: false }).share).toBeGreaterThan(rest)
  expect(strip([]).attachment.el.dataset).toMatchObject({ depth: '1' })
})

test('outside offers overlap to a third of a card and leave the room to the hand', () => {
  const view = createFixture().card('Opt')
  const items = Array.from({ length: 7 }, (_, i) => ({
    dataset: { piece: 'hand', id: String(i) } as Record<string, string>,
    matches: () => false,
    closest: () => null,
  }))
  const row = {
    id: 'hand',
    querySelectorAll: () => items,
    classList: { contains: () => false },
    toggleAttribute: () => false,
  } as unknown as HTMLElement
  const poses = layoutRow(row, lane, () => card(view), { ...settings, outsideCount: 3 }, 0).map(
    (piece) => piece.base,
  )
  const step = (i: number) => (poses[i + 1]!.x - poses[i]!.x) / poses[i]!.w
  expect(step(4)).toBeGreaterThan(0)
  expect(step(4)).toBeLessThanOrEqual(1 / 3 + 1e-6)
  expect(step(5)).toBeCloseTo(step(4))
  expect(step(0)).toBeGreaterThan(step(4))
  // A clear gap separates the two groups.
  expect(step(3)).toBeGreaterThan(1)
})
