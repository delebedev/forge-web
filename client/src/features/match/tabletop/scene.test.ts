import { expect, test } from 'bun:test'
import { freeRenderer } from './scene'

test('a leaving board shrinks its canvas before it loses the context', () => {
  const canvas = { width: 2880, height: 1800 } as HTMLCanvasElement
  let atLoss: number[] = []
  freeRenderer({
    domElement: canvas,
    dispose() {},
    forceContextLoss() {
      atLoss = [canvas.width, canvas.height]
    },
  })
  expect(atLoss).toEqual([1, 1])
})
