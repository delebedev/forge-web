import { expect, test } from 'bun:test'
import { ActionType } from '@engine/generated/gre'
import type { LegalAction } from '@engine/state/gre-view-types'
import { payPreviewOf } from './pay-preview'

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
