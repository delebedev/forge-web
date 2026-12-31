import { expect, test } from 'bun:test'
import { pastedTableInvite } from './paste-invite'

const origin = 'https://forge.example'
const code = 'aabb0011ccdd2233eeff445566778899'

test('pastes canonical table and draft invite URLs and keeps their room fragments', () => {
  expect(pastedTableInvite(`  ${origin}/play/table#${code}\n`, origin)).toBe(`/play/table#${code}`)
  expect(pastedTableInvite(`${origin}/play/table?pod#${code}`, origin)).toBe(
    `/play/table?pod#${code}`,
  )
  expect(pastedTableInvite(`${origin}/play/table/#${code}`, origin)).toBe(`/play/table#${code}`)
})

test('accepts a host-owned table only on the ordinary table route', () => {
  const owned = 'b'.repeat(40)
  expect(pastedTableInvite(origin + '/play/table#' + owned, origin)).toBe('/play/table#' + owned)
  expect(pastedTableInvite(origin + '/play/table?pod#' + owned, origin)).toBeNull()
  expect(pastedTableInvite(origin + '/play/table#' + owned.slice(1), origin)).toBeNull()
})

test('rejects other origins, unrelated paths, credentials, and extra arguments', () => {
  for (const input of [
    `https://elsewhere.example/play/table#${code}`,
    `http://forge.example/play/table#${code}`,
    `https://username@forge.example/play/table#${code}`,
    `//elsewhere.example/play/table#${code}`,
    `${origin}/play/friends#${code}`,
    `${origin}/play/table?as=2#${code}`,
    `${origin}/play/table?pod&forward=https://elsewhere.example#${code}`,
    `${origin}/play/table#short`,
    `${origin}/play/table#${code}/other`,
    'javascript:alert(1)',
  ]) {
    expect(pastedTableInvite(input, origin)).toBeNull()
  }
})
