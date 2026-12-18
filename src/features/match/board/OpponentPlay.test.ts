import { expect, test } from 'bun:test'
import { GameObjectType } from '@engine/generated/gre'
import type { CardView } from '@engine/state/gre-view-types'
import { opponentPlayCaption } from './OpponentPlay'

const view = (fields: Partial<CardView>) => ({ name: 'Opt', ...fields }) as CardView

test('The spotlight caption names only what the view records', () => {
  expect(opponentPlayCaption(view({ objectType: GameObjectType.Card }))).toBe('Opponent cast Opt')
  // A copy is never cast.
  expect(opponentPlayCaption(view({ objectType: GameObjectType.Card, copy: true }))).toBe(
    "Opponent's copy of Opt",
  )
  // An ability is named by its source, whether or not the view lists what triggered it.
  const source = view({ name: 'Llanowar Elves' })
  for (const triggeredBy of [undefined, ['Forest']]) {
    expect(
      opponentPlayCaption(
        view({
          name: 'Ability',
          objectType: GameObjectType.Ability,
          sourceCard: source,
          triggeredBy,
        }),
      ),
    ).toBe("Opponent's Llanowar Elves ability")
  }
})
