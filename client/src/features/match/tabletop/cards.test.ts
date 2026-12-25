import { expect, test } from 'bun:test'
import { GameObjectType, ZoneType } from '@engine/generated/gre'
import { createFixture } from '../catalogue/fixture-builder'
import { battlefield } from './cards'

const { action, board, card } = createFixture(9500)
const names = new Map<number, string>()

test('a permanent holding a card stays out of a pile of its equals and names the card', () => {
  const held = card('Questing Beast', {
    id: 1,
    owner: 'opponent',
    rules: "Enchanted creature can't attack.",
  })
  const relic = (id: number) => ({
    ...card('Memory Trap', { id, type: 'Enchantment' }),
    objectType: GameObjectType.Token,
  })
  const { ownSupports } = battlefield(
    board({ battlefield: [relic(2), { ...relic(3), exiledCards: [held] }, relic(4)] }),
    names,
  )
  expect(ownSupports.map((c) => [c.id, c.pile, c.attachments])).toEqual([
    [2, 2, []],
    [3, 1, [1]],
  ])
  expect(ownSupports[1]?.held).toMatchObject([{ id: 1, heldBy: 3 }])
  expect(ownSupports[1]?.modifiers).toMatchObject([
    { name: 'Questing Beast', held: true, text: '', warning: false },
  ])
})

test('a held card offered for play is shown beside the hand only', () => {
  const held = card('Questing Beast', { id: 11 })
  const host = { ...card('Memory Trap', { id: 12, type: 'Enchantment' }), exiledCards: [held] }
  const play = action('Cast', { card: held, zoneType: ZoneType.Exile })
  const { ownSupports } = battlefield(
    {
      ...board({ battlefield: [host] }),
      nonHandActionCards: [{ action: play, card: held }],
    },
    names,
  )
  expect(ownSupports[0]).toMatchObject({ attachments: [], held: [] })
})
