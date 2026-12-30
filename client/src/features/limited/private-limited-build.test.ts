import { expect, it } from 'bun:test'
import { podBuild, tableBuild } from './private-limited-build'

const rows = {
  mainDeck: [{ cardName: 'Plains', quantity: 3 }],
  sideboard: [{ cardName: 'Elk', quantity: 1 }],
}

it('reopens both private pools independently without accepting a stale tab', async () => {
  const key = crypto.randomUUID()
  const sealed = tableBuild(key, 'sealed')
  const draft = tableBuild(key, 'draft')
  const stale = tableBuild(key, 'sealed')
  const saved = { pool: ['Elk'], savedRows: rows }
  await sealed.save(saved)
  try {
    await draft.save({ pool: ['Bear'] })
    expect(tableBuild(key, 'sealed').value()).toEqual(saved)
    expect(tableBuild(key, 'draft').value()).toEqual({ pool: ['Bear'] })
    expect(await stale.save({ pool: ['Stale'] })).toBe('conflict')
    expect(tableBuild(`${key}:other`, 'sealed').value()).toBeUndefined()
    await draft.clear()
    expect(tableBuild(key, 'sealed').value()).toEqual(saved)
  } finally {
    await sealed.clear()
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
    expect(tableBuild(code, 'draft').value()).toBeUndefined()
  } finally {
    await first.clear()
  }
})
