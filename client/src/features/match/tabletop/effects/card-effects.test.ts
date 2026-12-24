import { expect, test } from 'bun:test'
import { Group, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import type { Piece } from '../meshes'
import { CardEffects } from './card-effects'

function fixture(commander = false) {
  const group = new Group()
  const face = new Mesh(new PlaneGeometry(), new MeshBasicMaterial())
  const card = { view: { commander }, type: 'Creature', id: 1, counters: [{ type: 1, count: 2 }] }
  const effects = new CardEffects({ group, face, card, el: { dataset: {} } } as Piece)
  return { effects, card, group }
}

test('counter changes briefly animate, initial counters and unchanged frames stay still', () => {
  const { effects, card, group } = fixture()
  const draw = (now: number) => effects.draw(now, false, () => {})
  effects.sync(0, false, 200)
  expect(draw(0)).toBe(false)
  expect(group.children).toHaveLength(0)
  card.counters[0].count++
  effects.sync(100, false, 200)
  expect(draw(120)).toBe(true)
  effects.sync(600, false, 200)
  expect(draw(760)).toBe(false)
  effects.dispose()
  expect(group.children).toHaveLength(0)
})

test('a commander keeps its finish when motion stops and releases it on status loss', () => {
  const { effects, card, group } = fixture(true)
  let frames = 0
  const request = () => {
    frames++
  }
  effects.sync(0, true, 200)
  effects.draw(50, false, request)
  expect(frames).toBe(1)
  effects.draw(60, true, request)
  effects.draw(70, false, request)
  expect(frames).toBe(1)
  expect(group.children).toHaveLength(1)
  card.view.commander = false
  effects.sync(100, false, 200)
  expect(group.children).toHaveLength(0)
})

test('target light settles without polling and clears as soon as the offer ends', () => {
  const { effects, group } = fixture()
  const draw = (now: number, reduced = false) => effects.draw(now, reduced, () => {})
  effects.offer = 'target'
  expect(draw(0)).toBe(true)
  expect(draw(800)).toBe(false)
  expect(group.children[0].visible).toBe(true)
  effects.offer = undefined
  expect(draw(810)).toBe(false)
  expect(group.children[0].visible).toBe(false)
  effects.offer = 'action'
  expect(draw(820, true)).toBe(false)
  expect(group.children[0].visible).toBe(true)
  effects.dispose()
})
