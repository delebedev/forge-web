import { expect, test } from 'bun:test'
import { ActionType } from '@engine/generated/gre'
import type { CardView, LegalAction } from '@engine/state/gre-view-types'
import { boardPayPreview, payPreviewOf } from './pay-preview'

const offer = (payWith?: number[]): LegalAction => ({
  actionType: ActionType.Cast,
  instanceId: 1,
  grpId: 1,
  facetId: 0,
  abilityGrpId: 0,
  uniqueAbilityId: 0,
  sourceId: 0,
  alternativeGrpId: 0,
  alternativeSourceZcid: 0,
  zoneType: 31,
  hasAlternativeCost: false,
  label: 'Cast',
  cardName: 'Card',
  shouldStop: false,
  ...(payWith ? { payWith } : {}),
})

test("A card's one offered play previews the engine's payment", () => {
  expect(payPreviewOf([offer([4, 5])])).toEqual([4, 5])
})

test('No preview without an engine payment or with several ways to play', () => {
  expect(payPreviewOf([])).toEqual([])
  expect(payPreviewOf([offer()])).toEqual([])
  expect(payPreviewOf([offer([4]), offer([5])])).toEqual([])
  expect(payPreviewOf([offer([4]), offer()])).toEqual([])
})

test('A held or dragged hand card previews the play a drop submits; a hovered one its one offer', () => {
  const hand = [{ instanceId: 1 } as CardView]
  const offered = [offer([4, 5])]
  expect([...boardPayPreview(hand, offered, hand[0]!, null)]).toEqual([4, 5])
  expect([...boardPayPreview(hand, offered, null, offer([6]))]).toEqual([6])
  expect([...boardPayPreview(hand, offered, null, offer())]).toEqual([])
  expect([...boardPayPreview(hand, offered, null, null)]).toEqual([])
  // Pointing at a permanent previews nothing, even one sharing the offer's id.
  expect([...boardPayPreview([], offered, { instanceId: 1 } as CardView, null)]).toEqual([])
})
