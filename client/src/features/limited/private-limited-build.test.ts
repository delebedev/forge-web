import { expect, it } from 'bun:test'
import { podBuild, tableBuild } from './private-limited-build'

const rows = {
  mainDeck: [{ cardName: 'Plains', quantity: 3 }],
  sideboard: [{ cardName: 'Elk', quantity: 1 }],
}

it('reopens a private pool with its edits without changing a stale tab or another seat', async () => {
  const key = crypto.randomUUID()
  const first = tableBuild(key)
  const stale = tableBuild(key)
  const saved = { mode: 'sealed' as const, pool: ['Elk'], savedRows: rows }
  await first.save(saved)
  try {
    expect(tableBuild(key).value()).toEqual(saved)
    expect(await stale.save({ mode: 'draft', pool: ['Bear'] })).toBe('conflict')
    expect(tableBuild(key).value()).toEqual(saved)
    expect(tableBuild(`${key}:other`).value()).toBeUndefined()
  } finally {
    await first.clear()
  }
})

it('a pod submission reply cannot clear an edit made after the submit', async () => {
  const code = crypto.randomUUID()
  const first = podBuild(code)
  await first.save(rows)
  const submitted = first.id()
  const newer = { ...rows, mainDeck: [{ cardName: 'Island', quantity: 4 }] }
  await first.save(newer)
  try {
    await first.clear(submitted)
    expect(podBuild(code).value()).toEqual(newer)
    expect(tableBuild(code).value()).toBeUndefined()
  } finally {
    await first.clear()
  }
})
