// Run with node after browser:assets. Check a host reload between two people's picks.
import assert from 'node:assert/strict'
import { NodeEngine } from './wasm-engine-node.ts'

const load = () =>
  NodeEngine.load('browser-engine/build/wasm', 'client/public/browser-engine/catalog')
const host = await load()
const picks: unknown[] = []
const request = {
  seed: 37,
  humans: [2, 6],
  packSets: ['FDN', 'FDN', 'FDN'],
  picks,
  catalogVersion: host.catalogVersion,
}
const read = async (node: NodeEngine) => {
  const answer = await node.engine.draftPod(JSON.stringify(request))
  assert.ok(answer, node.engine.failureDiagnostic())
  return answer
}
type View = {
  seat: number
  turn: number
  packId: number | null
  pack: string[]
  pool: string[]
  complete: boolean
}
const elapsed: number[] = []
let answer = await read(host)
let restored: NodeEngine | undefined
for (let turn = 0; turn < 42; turn++) {
  const views = JSON.parse(answer) as View[]
  assert.deepEqual(
    views.map((v) => v.seat),
    request.humans,
  )
  for (const view of views) {
    assert.equal(view.turn, turn)
    assert.equal(view.pack.length, 14 - (turn % 14))
    const { seat, packId } = view
    picks.push({ seat, turn, packId, slot: 0, card: view.pack[0], sideboard: false })
    const start = performance.now()
    answer = await read(host)
    elapsed.push(performance.now() - start)
    if (picks.length === 1 || picks.length === 79) {
      const cold = performance.now()
      restored = await load()
      assert.equal(await read(restored), answer)
      console.log(
        'Cold restore after %d picks took %d ms',
        picks.length,
        Math.round(performance.now() - cold),
      )
    } else if (restored) {
      assert.equal(await read(restored), answer)
    }
  }
}
const final = JSON.parse(answer) as View[]
assert.ok(final.every((v) => v.complete && v.pool.length === 42 && v.pack.length === 0))
elapsed.sort((a, b) => a - b)
console.log(
  'Both pools match after 84 picks. Median %d ms, max %d ms',
  Math.round(elapsed[42]!),
  Math.round(elapsed.at(-1)!),
)
