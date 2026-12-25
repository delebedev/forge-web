import { expect, test } from 'bun:test'
import { card } from './cards'
import { heldWidth, layoutRow } from './layout'
import { createFixture } from '../catalogue/fixture-builder'

const settings = { wide: true, spread: 0.5 }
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

test('the cards a permanent holds take at most the room of one card', () => {
  const view = createFixture().card('Grizzly Bears', { pt: '2/2' })
  const room = (count: number) => {
    const items = Array.from({ length: count + 2 }, (_, i) => ({
      dataset: (i < count
        ? { piece: 'attachment', heldBy: '9', id: String(i) }
        : { piece: 'creature', id: String(9 + i - count) }) as Record<string, string>,
      matches: () => false,
      closest: () => null,
    }))
    const row = {
      querySelectorAll: () => items,
      classList: { contains: () => false },
      toggleAttribute: () => false,
    } as unknown as HTMLElement
    const poses = layoutRow(row, lane, () => card(view), settings, 0)
    const x = (i: number) => poses[i]!.base.x
    expect(poses.every((pose) => pose.width > 0)).toBe(true)
    return (x(count) - x(0)) / (x(count + 1) - x(count))
  }
  expect(room(1)).toBeLessThan(0.5)
  expect(room(6)).toBeCloseTo(1)
  const host = (count: number) => ({ ...card(view), held: Array(count).fill(card(view)) })
  expect(heldWidth(host(1))).toBeLessThan(0.5)
  expect(heldWidth(host(6))).toBe(1)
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

test('a crowded row scrolls in a match, a recap included, and is fitted on a board that is only watched', () => {
  const view = createFixture().card('Forest')
  const items = Array.from({ length: 30 }, (_, i) => ({
    dataset: { piece: 'land', id: String(i) } as Record<string, string>,
    matches: () => false,
    closest: () => null,
  }))
  // A recap makes the table inside the surface inert, the landing page the surface itself.
  const scrolls = (inert: '#game[inert]' | '.tabletop-surface[inert]') => {
    let scroll = false
    const rect = globalThis.DOMRect
    globalThis.DOMRect = function (left: number, top: number, width: number, height: number) {
      return { left, top, width, height }
    } as never
    const row = {
      querySelectorAll: () => items,
      classList: { contains: (name: string) => name === 'lands' },
      getBoundingClientRect: () => lane,
      closest: (selector: string) => (inert.endsWith(selector) ? {} : null),
      toggleAttribute: (_: string, on: boolean) => (scroll = on),
      style: { setProperty: () => {} },
      scrollLeft: 0,
    } as unknown as HTMLElement
    try {
      layoutRow(row, lane, () => card(view), settings, 0)
    } finally {
      globalThis.DOMRect = rect
    }
    return scroll
  }
  expect(scrolls('#game[inert]')).toBe(true)
  expect(scrolls('.tabletop-surface[inert]')).toBe(false)
})
