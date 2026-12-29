import { expect, spyOn, test } from 'bun:test'
import * as browserRelease from '@engine/worker/browser-release'
import { liveRelease } from '@shared/release/live-release'
import { installCardIndexForTest, loadCardIndex } from './card-index'
import { testCardIndex } from './card-index-test-fixtures'

const index = testCardIndex(
  [
    {
      grpId: 1,
      name: 'Fire // Ice',
      linkedFaces: [
        { grpId: 11, name: 'Fire' },
        { grpId: 12, name: 'Ice' },
      ],
      searchNames: ['Fire', 'Ice'],
    },
    { grpId: 2, name: 'Icy Manipulator', canBeCommander: false },
    { grpId: 3, name: 'Delver of Secrets' },
    {
      grpId: 5,
      name: 'Bonecrusher Giant',
      linkedFaces: [{ grpId: 15, name: 'Stomp' }],
      searchNames: ['Stomp', 'Bonecrusher Giant // Stomp'],
    },
    { grpId: 4, name: 'Isamaru, Hound of Konda', canBeCommander: true },
    { grpId: 6, name: 'Ghalta the Immovable' },
    { grpId: 7, name: "Wizard's Staff" },
    { grpId: 8, name: 'Lim-Dûl the Necromancer' },
  ],
  [],
  {
    '0:delver of secrets': ['https://cards.example/front.jpg', 'https://cards.example/back.jpg'],
    'artist:0:delver of secrets': ['Front artist', 'Back artist'],
    '1:goblin': ['https://cards.example/goblin.jpg', null],
    '0:soldier': ['https://cards.example/soldier-card.jpg', null],
    '1:soldier': ['https://cards.example/soldier-token.jpg', null],
    '0:a-delver of secrets': ['https://cards.example/front.jpg', null],
  },
)

test('search matches card and face names case-insensitively in catalog order', () => {
  expect(index.search('IC').map((card) => card.name)).toEqual(['Fire // Ice', 'Icy Manipulator'])
  expect(index.search('ic', 1).map((card) => card.name)).toEqual(['Fire // Ice'])
  expect(index.search('stomp').map((card) => card.name)).toEqual(['Bonecrusher Giant'])
  expect(index.search('giant // stomp').map((card) => card.name)).toEqual(['Bonecrusher Giant'])
})

test('search ignores punctuation, spacing and diacritics on both sides', () => {
  expect(index.search('ghalta, the immovable').map((card) => card.name)).toEqual([
    'Ghalta the Immovable',
  ])
  expect(index.search('isamaru hound').map((card) => card.name)).toEqual([
    'Isamaru, Hound of Konda',
  ])
  expect(index.search('wizards staff').map((card) => card.name)).toEqual(["Wizard's Staff"])
  expect(index.search('lim dul').map((card) => card.name)).toEqual(['Lim-Dûl the Necromancer'])
  expect(index.search('fire ice').map((card) => card.name)).toEqual(['Fire // Ice'])
  expect(index.search(', //')).toEqual([])
})

test('cards are identified by name and keep the DTO defaults', () => {
  const card = index.card(' isamaru, hound of konda ')
  expect(card?.grpId).toBe(4)
  expect(card?.canBeCommander).toBe(true)
  expect(card?.keywords).toEqual([])
  expect(index.card('Fire // Ice')?.linkedFaces.map((face) => face.name)).toEqual(['Fire', 'Ice'])
})

test('artwork resolves front, back and token rows', () => {
  expect(index.artwork('Delver of Secrets')?.artist).toBe('Front artist')
  expect(index.artwork('Delver of Secrets', true)?.artist).toBe('Back artist')
  expect(index.artwork('Delver of Secrets')?.imageUrl).toBe('https://cards.example/front.jpg')
  expect(index.artwork('Delver of Secrets', true)?.imageUrl).toBe('https://cards.example/back.jpg')
  expect(index.artwork('Goblin Token', true)?.imageUrl).toBe('https://cards.example/goblin.jpg')
  expect(index.artwork('Soldier Token')?.imageUrl).toBe('https://cards.example/soldier-token.jpg')
  expect(index.artwork('Soldier')?.imageUrl).toBe('https://cards.example/soldier-card.jpg')
  expect(index.artwork('Missing')).toBeUndefined()
  expect(index.artwork('A-Delver of Secrets')).toBeUndefined()
})

test('a malformed index is rejected', () => {
  expect(() => testCardIndex([{ grpId: 5 } as never])).toThrow()
})

test('card files that are gone or have another shape ask for a reload of an older page', async () => {
  installCardIndexForTest(null)
  const pageFailed = spyOn(liveRelease, 'pageFailed').mockResolvedValue()
  const bytes = spyOn(browserRelease, 'releaseAssetBytes').mockRejectedValue(new Error('404'))
  try {
    expect(await loadCardIndex().catch((error: Error) => error.message)).toBe('404')
    expect(pageFailed).toHaveBeenCalledTimes(1)
    bytes.mockImplementation(async () => new TextEncoder().encode('{"cards":"new shape"}'))
    expect(await loadCardIndex().catch(() => 'unreadable')).toBe('unreadable')
    expect(pageFailed).toHaveBeenCalledTimes(2)
  } finally {
    bytes.mockRestore()
    pageFailed.mockRestore()
  }
})

test('colors come from the index, and colorless is not the same as unknown', () => {
  const cards = [
    { grpId: 1, name: 'Fathom Feeder' },
    { grpId: 2, name: 'Westvale Abbey', linkedFaces: [{ grpId: 12, name: 'Ormendahl' }] },
    { grpId: 3, name: 'Pact of Negation' },
    { grpId: 4, name: 'A card Forge lacks' },
  ]
  const colors = { colorIdentity: '642?', printedColors: '0042?' }
  const [feeder, abbey, pact, unknown] = testCardIndex(cards, [], {}, colors).cards
  expect(feeder).toMatchObject({ colorIdentity: ['U', 'B'], printedColors: [] })
  expect(abbey).toMatchObject({ colorIdentity: ['B'], printedColors: [] })
  expect(abbey!.linkedFaces[0]!.printedColors).toEqual(['B'])
  expect(pact!.printedColors).toEqual(['U'])
  expect(unknown!.colorIdentity).toBeUndefined()
  expect(unknown!.printedColors).toBeUndefined()

  const older = testCardIndex(cards)
  expect(older.cards[0]!.colorIdentity).toBeUndefined()
  expect(older.offIdentityCards(older.cards[0]!)).toBeNull()
})
