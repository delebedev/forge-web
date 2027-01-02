import { expect, test } from 'bun:test'
import { promptCatalogSource } from './prompt-catalog.mjs'

const ids = { ONE: 10, THREE: 30, OTHER: 50, CARD: 40, ALIAS: 10, HAND: 60 }
const draw = { fixed: { 1: 'ONE', 3: 'THREE' }, variable: 'OTHER' }
const generate = (optionalAction: object) =>
  promptCatalogSource(JSON.stringify({ ids, optionalAction }))

test('aliases survive while the family lookup records how to read each argument', () => {
  const source = generate({ draw, tap: { recipient: 'CARD' }, discardHand: { plain: 'HAND' } })
  expect(source).toContain('ALIAS: 10,')
  expect(source).toContain("[PROMPT_IDS.THREE, { kind: 'draw', argument: 'amount', amount: 3 }]")
  expect(source).toContain(
    "[PROMPT_IDS.OTHER, { kind: 'draw', argument: 'amount', amount: 'parameter' }]",
  )
  expect(source).toContain("[PROMPT_IDS.CARD, { kind: 'tap', argument: 'recipient' }]")
  expect(source).toContain("[PROMPT_IDS.HAND, { kind: 'discardHand', argument: 'none' }]")
  expect(generate({ payEnergy: { fixed: { 1: 'ONE' } } })).not.toContain("'parameter'")
})

test('the Explore presentation binds the pin’s Explore ID to a recipient when available', () => {
  const optionalAction = { draw }
  expect(generate(optionalAction)).not.toContain('exploreGraveyard')
  const source = promptCatalogSource(
    JSON.stringify({ ids: { ...ids, OPTIONAL_EXPLORE_GRAVEYARD: 115 }, optionalAction }),
  )
  expect(source).toContain(
    "[PROMPT_IDS.OPTIONAL_EXPLORE_GRAVEYARD, { kind: 'exploreGraveyard', argument: 'recipient' }]",
  )
})

test('a partial or ambiguous optional prompt catalog cannot be published', () => {
  expect(() => generate({ draw, exile: { recipient: 'ALIAS' } })).toThrow('Duplicate')
  expect(() => generate({ draw: { fixed: { 0: 'ONE' } } })).toThrow('fixed amount')
  expect(() => generate({ draw: { ...draw, variable: 'MISSING' } })).toThrow('Unknown')
  expect(() => generate({ draw: { ...draw, recipient: 'CARD' } })).toThrow('shape')
  expect(() => generate({})).toThrow('Empty')
  expect(() => promptCatalogSource('{"ids":{}}')).toThrow('Expected')
})
