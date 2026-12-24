import { expect, mock, test } from 'bun:test'
import { Mesh } from 'three'
import { Spread, tuckToggle } from './groups'

const base = { x: 120, y: 240, z: 4, yaw: 0, w: 100, h: 110 }

function fixture(kind: string, depth = 1) {
  const spread = new Spread()
  let open = false
  let frames = 0
  const copy = new Mesh()
  const node = {
    base,
    kind,
    copies: [copy],
    el: { dataset: { depth: String(depth) }, hasAttribute: () => open },
  }
  return {
    copy,
    frames: () => frames,
    draw(now: number, preview: boolean, reduced = false, moving = false) {
      open = preview
      return spread.pose(node, base, now, reduced, () => frames++, moving)
    },
  }
}

test('peeking exposes successive attachment names without shifting their strips sideways', () => {
  const front = fixture('attachment')
  const back = fixture('attachment', 2)
  const one = front.draw(0, true, true)
  const two = back.draw(0, true, true)
  expect(two.y).toBeLessThan(one.y)
  expect(one.y).toBeLessThan(base.y)
  expect(two.x).toBe(base.x)
  expect(front.draw(10, false, true)).toEqual(base)
  expect(front.frames()).toBe(0)
})

test('a pile can reverse mid-preview and settles without another idle frame', () => {
  const lands = fixture('land')
  lands.draw(0, false)
  const rest = lands.copy.position.clone()
  lands.draw(20, true)
  lands.draw(110, true)
  expect(lands.copy.position.y).toBeGreaterThan(rest.y)
  const raised = lands.copy.position.y
  lands.draw(120, false)
  expect(lands.copy.position.y).toBe(raised)
  lands.draw(150, false)
  expect(lands.copy.position.y).toBeLessThan(raised)
  expect(lands.copy.position.y).toBeGreaterThan(rest.y)
  const pending = lands.frames()
  lands.draw(300, false)
  expect(lands.copy.position).toEqual(rest)
  expect(lands.frames()).toBe(pending)
})

test('an attachment previewed during a motion rises again when the motion ends', () => {
  const aura = fixture('attachment')
  aura.draw(0, true, true)
  expect(aura.draw(100, true, false, true)).toEqual(base)
  const pending = aura.frames()
  const landed = aura.draw(116, true)
  expect(landed.y).toBeLessThan(base.y)
  expect(aura.frames()).toBeGreaterThan(pending)
  expect(aura.draw(400, true).y).toBeLessThan(landed.y)
})

test('a full lane moves its own toggle, not the first toggle beside it', () => {
  const style = { setProperty: mock() }
  const querySelector = mock((_selector: string) => ({ hidden: false, style }))
  const row = { id: 'blockers', parentElement: { querySelector }, hasAttribute: () => false }
  tuckToggle(row as unknown as HTMLElement, 300, { right: 400 } as DOMRect)
  expect(querySelector).toHaveBeenCalledWith('[aria-controls="blockers"]')
  expect(style.setProperty).toHaveBeenCalledWith('--tuck', '-95px')
})
