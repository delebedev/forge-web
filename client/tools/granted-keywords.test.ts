import { expect, test } from 'bun:test'
import { grantedKeywordsSource } from './granted-keywords.mjs'

const table = (...entries: string[]) =>
  `object KeywordGrpIds {\n    private val table =\n        mapOf(\n${entries
    .map((entry) => `            ${entry}`)
    .join(
      '\n',
    )}\n        )\n\n    private val printedOnly =\n        mapOf(\n            "Flash" to 7,\n        )\n}\n`

test('names each granted row as cards print it, in id order, without protection', () => {
  const source = grantedKeywordsSource(
    table('"Haste" to 9,', '// Shared rows.', '"Double Strike" to 3,', '"Protection" to 21,'),
  )
  expect(source).toContain("new Map([\n  [3, 'Double strike'],\n  [9, 'Haste'],\n])")
})

test('a table it cannot read in full fails instead of losing a keyword', () => {
  expect(() => grantedKeywordsSource('object KeywordGrpIds')).toThrow('has no `table` map')
  expect(() => grantedKeywordsSource(table('"Haste" to HASTE,'))).toThrow('"Haste" to HASTE')
  expect(() => grantedKeywordsSource(table('"Haste" to 9,', '"Flash" to 9,'))).toThrow(
    '"Flash" to 9',
  )
})
