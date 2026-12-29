import { expect, it } from 'bun:test'
import { positionConfig, positionHash } from './position-link'

const state = `ActivePlayer=Human
ActivePhase=Main1
HumanLife=20
AILife=6
humanhand=Lightning Bolt
humanbattlefield=Mountain;Mountain|Tapped`

function rawHash(text: string) {
  return '#v1.' + Buffer.from(Bun.gzipSync(text)).toString('base64url')
}

it('shares only the opening, with fixed private launch settings', async () => {
  const hash = await positionHash('[metadata]\nSolution:secret\n[state]\n# note\n' + state)
  expect(hash).toMatch(/^#v1\.[\w-]+$/)
  const config = await positionConfig(hash)
  expect(config).toMatchObject({ gameType: 'puzzle', privateMatch: true, seed: 42 })
  expect(config.puzzleText.split('[state]\n')).toEqual([
    expect.not.stringContaining('secret'),
    state,
  ])
})

it('rejects invalid fields even when the link was made outside the CLI', () => {
  for (const extra of [
    'AILife=4',
    'aihand=Island|Script:abc',
    'aihand=T:token',
    'aihand=Island\rOther=1',
    'aihand=' + 'Island;'.repeat(100) + 'Island',
  ]) {
    const bad = state + '\n' + extra
    expect(positionHash('[state]\n' + bad)).rejects.toThrow()
    expect(positionConfig(rawHash(bad))).rejects.toThrow()
  }
})

it('preserves punctuation in real card names', async () => {
  const cards = 'aihand=Circle of Protection: Red;+2 Mace;Summon: Brynhildr'
  const hash = await positionHash('[state]\n' + state + '\n' + cards)
  expect((await positionConfig(hash)).puzzleText).toContain(cards)
})

it('rejects unsupported versions with otherwise valid data', async () => {
  const hash = rawHash(state)
  expect((await positionConfig(hash)).puzzleText).toContain(state)
  expect(positionConfig(hash.replace('#v1.', '#v2.'))).rejects.toThrow('Invalid position link')
})

it('bounds encoded length separately from inflated size', async () => {
  const large = state + '\nailibrary=' + Array(80).fill('A'.repeat(90)).join(';')
  expect((await positionConfig(rawHash(large))).puzzleText).toContain(large)
  const uncompressed = Buffer.from(Bun.gzipSync(large, { level: 0 })).toString('base64url')
  expect(positionConfig('#v1.' + uncompressed)).rejects.toThrow('Position exceeds the link limit')
  const inflated = large.replaceAll('A'.repeat(90), '界'.repeat(90))
  expect(positionConfig(rawHash(inflated))).rejects.toThrow('Position exceeds 16 KiB')
})

it('rejects missing, malformed and corrupt data', () => {
  for (const hash of ['', '#v1.!!!', '#v1.AAAA']) {
    expect(positionConfig(hash)).rejects.toThrow()
  }
})
