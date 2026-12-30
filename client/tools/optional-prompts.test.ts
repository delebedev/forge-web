import { expect, test } from 'bun:test'
import { optionalPromptsSource } from './optional-prompts.mjs'

const catalog = (...declarations: string[]) =>
  `object OptionalPromptCatalog {\n${declarations.join('\n')}\n}`
const count = 'val draw = Counted(variable = 50, fixed = mapOf(1 to 10, 3 to 30))'

test('the reverse lookup preserves sparse fixed counts, the variable ID and a recipient', () => {
  const source = optionalPromptsSource(catalog(count, 'val exile = Recipient(id = 40)'))
  expect(source).toContain("[30, { kind: 'draw', amount: 3 }]")
  expect(source).toContain("[50, { kind: 'draw', amount: 'parameter' }]")
  expect(source).toContain("[40, { kind: 'exile', recipient: true }]")
})

test('a partial or ambiguous optional prompt catalog cannot be published', () => {
  expect(() => optionalPromptsSource(catalog(count, 'val exile = Recipient(id = 10)'))).toThrow(
    'Duplicate',
  )
  expect(() => optionalPromptsSource(catalog(count.replace('3 to', '1 to')))).toThrow(
    'fixed amount',
  )
  expect(() => optionalPromptsSource(catalog(count, 'val other = Unsupported(20)'))).toThrow(
    'Unknown',
  )
  expect(() => optionalPromptsSource('')).toThrow('Missing')
})
