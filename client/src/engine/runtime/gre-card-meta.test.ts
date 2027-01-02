import { httpCardMeta } from '@shared/api/http-test-fixtures'
import { expect, test } from 'bun:test'
import { parseGreCardMeta } from './gre-card-meta'

test('a combined tap and sacrifice cost survives card metadata decoding', () => {
  const ability = {
    text: 'Add one mana of any color.',
    tapsSource: true,
    otherActivationCost: 'Sacrifice this token',
  }
  const meta = parseGreCardMeta({ 42: { abilities: { 7: ability } } })
  expect(meta.get(42)?.abilities?.[7]).toMatchObject(ability)
})

test('definition fields survive decoding with the declared face order', () => {
  const abilities = {
    7: { text: 'Draw a card.', loyaltyCost: '−X' },
    9: { text: 'Draw a card.', loyaltyCost: '+1' },
    12: { text: 'Scry 1.', roomName: 'The — Hall' },
    13: { text: 'Mountaincycling {2}', keywordTitle: 'Mountaincycling' },
    14: { text: 'Return target permanent.', modeTitle: 'Advanced' },
  }
  const card = parseGreCardMeta({
    42: { loyaltyAbilityGrpIds: [9, 7, '7', 0, 9], abilities },
  }).get(42)
  expect(card?.loyaltyAbilityGrpIds).toEqual([9, 7])
  expect(card?.abilities).toMatchObject(abilities)
})

test('only positive integer Fabricate amounts survive ability metadata decoding', () => {
  const abilities = parseGreCardMeta({
    42: {
      abilities: {
        7: { text: 'Fabricate', fabricateAmount: 2 },
        8: { text: 'Fabricate', fabricateAmount: 0 },
        9: { text: 'Fabricate', fabricateAmount: 1.5 },
        10: { text: 'Fabricate', fabricateAmount: '1' },
      },
    },
  }).get(42)?.abilities
  expect(abilities).toEqual({
    7: { text: 'Fabricate', manaCost: null, fabricateAmount: 2 },
    8: { text: 'Fabricate', manaCost: null },
    9: { text: 'Fabricate', manaCost: null },
    10: { text: 'Fabricate', manaCost: null },
  })
})

test('card metadata parses localized ability presentation', () => {
  const metadata = parseGreCardMeta({
    42: httpCardMeta(42, {
      name: 'Modal Card',
      setCode: 'NEO',
      rarity: 'MythicRare',
      loyalty: '3',
      defense: '4',
      faceLayout: 'Modal',
      rulesText: 'Choose one —\n• First mode\n• Second mode',
      linkedFaceGrpIds: [43, 44],
      mechanicHelp: [
        {
          keyword: 'Ninjutsu',
          title: 'Ninjutsu',
          description: 'Return an unblocked attacker you control to hand.',
          cost: '{2}{B}',
          version: 1,
        },
      ],
      abilities: {
        7: { text: 'First mode', manaCost: '{1}{U}', keyword: null },
        8: { text: 'Second mode', keyword: 'Flanking', manaCost: null },
      },
    }),
  })

  expect(metadata.get(42)?.abilities).toEqual({
    7: { text: 'First mode', manaCost: '{1}{U}' },
    8: { text: 'Second mode', manaCost: null, keyword: 'Flanking' },
  })
  expect(metadata.get(42)?.rulesText).toBe('Choose one —\n• First mode\n• Second mode')
  expect(metadata.get(42)?.linkedFaceGrpIds).toEqual([43, 44])
  expect(metadata.get(42)).toMatchObject({
    loyalty: '3',
    defense: '4',
    faceLayout: 'Modal',
    setCode: 'NEO',
    rarity: 'MythicRare',
  })
  expect(metadata.get(42)?.mechanicHelp).toEqual([
    {
      keyword: 'Ninjutsu',
      title: 'Ninjutsu',
      description: 'Return an unblocked attacker you control to hand.',
      cost: '{2}{B}',
      version: 1,
    },
  ])
})

test('presentation normalization omits malformed ability entries', () => {
  const metadata = parseGreCardMeta({
    42: {
      setCode: 4,
      rarity: [],
      mechanicHelp: [
        { keyword: 'Menace', title: 'Menace' },
        { keyword: 4, title: 'Bad', description: 'Bad' },
        { keyword: 'Gift', title: 'Gift', description: 'They %s.' },
        { keyword: 'Gift', title: 'Gift', description: 'Unknown version.', version: 2 },
        { keyword: 'Gift', title: 'Gift', description: 'Bad anchor.', version: 1, reminderAt: '5' },
      ],
      abilities: {
        bad: { text: 'Bad id' },
        7: { text: 12 },
        8: { text: 'Usable', manaCost: 3 },
      },
    },
  })
  expect(metadata.get(42)?.abilities).toEqual({ 8: { text: 'Usable', manaCost: null } })
  expect(metadata.get(42)?.mechanicHelp).toEqual([])
  expect(metadata.get(42)).toMatchObject({ setCode: null, rarity: null })
})

test('only numeric ability bases survive the journal boundary', () => {
  const abilities = parseGreCardMeta({
    1: {
      abilities: {
        20: { text: 'Cost', baseId: 221 },
        21: { text: 'Cost', baseId: '221' },
        22: { text: 'Cost', baseId: 0 },
      },
    },
  }).get(1)?.abilities
  expect(abilities?.[20]?.baseId).toBe(221)
  expect(abilities?.[21]?.baseId).toBeUndefined()
  expect(abilities?.[22]?.baseId).toBeUndefined()
})
