import { expect, test } from 'bun:test'
import { Mesh } from 'three'
import { Spread } from './groups'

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
    draw(now: number, preview: boolean, reduced = false) {
      open = preview
      return spread.pose(node, base, now, reduced, () => {
        frames++
      })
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
  lands.draw(120, false)
  const pending = lands.frames()
  lands.draw(300, false)
  expect(lands.copy.position).toEqual(rest)
  expect(lands.frames()).toBe(pending)
})
