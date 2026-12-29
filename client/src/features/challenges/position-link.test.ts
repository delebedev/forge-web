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

it('rejects invalid fields even when the link was made outside the CLI', async () => {
  for (const extra of [
    'AILife=4',
    'aihand=Island|Script:abc',
    'aihand=Island\rOther=1',
    'aihand=' + 'Island;'.repeat(256) + 'Island',
  ]) {
    const bad = state + '\n' + extra
    await expect(positionHash('[state]\n' + bad)).rejects.toThrow()
    await expect(positionConfig(rawHash(bad))).rejects.toThrow()
  }
})

it('rejects malformed, unknown and oversized links before launch', async () => {
  for (const hash of [
    '',
    '#v2.xyz',
    '#v1.!!!',
    '#v1.AAAA',
    '#v1.' + 'A'.repeat(8193),
    rawHash('a'.repeat(20000)),
  ]) {
    await expect(positionConfig(hash)).rejects.toThrow()
  }
})
