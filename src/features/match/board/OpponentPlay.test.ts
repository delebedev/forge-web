import { expect, test } from 'bun:test'
import { GameObjectType } from '@engine/generated/gre'
import type { CardView } from '@engine/state/gre-view-types'
import { opponentPlayCaption } from './OpponentPlay'

const view = (fields: Partial<CardView>) => ({ name: 'Opt', ...fields }) as CardView

test("The spotlight caption says what the opponent did, in the source card's name", () => {
  expect(opponentPlayCaption(view({ objectType: GameObjectType.Card }))).toBe('Opponent cast Opt')
  const source = view({ name: 'Llanowar Elves' })
  expect(
    opponentPlayCaption(
      view({ name: 'Ability', objectType: GameObjectType.Ability, sourceCard: source }),
    ),
  ).toBe('Opponent activated Llanowar Elves')
  expect(
    opponentPlayCaption(
      view({
        name: 'Ability',
        objectType: GameObjectType.Ability,
        sourceCard: source,
        triggeredBy: ['Forest'],
      }),
    ),
  ).toBe("Opponent's Llanowar Elves triggered")
})
