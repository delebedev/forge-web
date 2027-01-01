import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionType, ManaColor, type Action } from '@engine/generated/gre'
import { deriveLegalActions } from '@engine/state/gre-legal-actions'
import type { AbilityMeta, CardMeta } from '@engine/state/gre-view-types'
import { midgameBoard } from '../catalogue/fixtures'
import { card } from './cards'
import { offerOf } from './casting'
import { ManaAbilities } from './mana'

const source = card({ ...midgameBoard().battlefield[0]!, name: 'Heart of Ramos' })

function mana(abilityGrpId: number, colors = [ManaColor.Red]): Action {
  return {
    actionType: ActionType.ActivateMana,
    instanceId: source.id,
    grpId: 42,
    abilityGrpId,
    manaPaymentOptions: colors.map((color) => ({ mana: [{ color }] })),
    manaSelections: [
      {
        instanceId: source.id,
        selectionCount: 1,
        options: colors.map((selectedColor) => ({ selectedColor })),
      },
    ],
  }
}

function chooser(abilities: Record<number, AbilityMeta>, actions: Action[]) {
  const tables = { objects: new Map(), zones: new Map(), players: new Map() }
  const metadata = new Map<number, CardMeta>([[42, { grpId: 42, name: source.name, abilities }]])
  const offers = deriveLegalActions(actions, tables, metadata).map((action) => offerOf(action))
  return renderToStaticMarkup(<ManaAbilities menu={{ card: source, offers, close: () => {} }} />)
}

test('the visible color suffix is redundant when both effects show the one offered output', () => {
  const html = chooser(
    {
      7: { text: 'Add {R}.', tapsSource: true },
      8: { text: 'Add {R}.', otherActivationCost: 'Sacrifice this permanent' },
    },
    [mana(8), mana(7)],
  )
  expect(html).toContain('Sacrifice this permanent')
  expect(html).toContain('aria-label="T"')
  expect(html).toContain('data-ability-grp-id="7"')
  expect(html).toContain('data-ability-grp-id="8"')
  expect(html.match(/class="spoken"> \(Red\)<\/span>/g)).toHaveLength(2)
})

test('a red fee and a legacy full description cannot stand in for a generic effect’s output', () => {
  const generic = chooser({ 7: { text: 'Add one mana of any color.', tapsSource: true } }, [
    { ...mana(7), manaCost: [{ count: 1, color: [ManaColor.Red] }] },
  ])
  expect(generic).toContain('. (Red)')
  expect(generic).toContain('aria-label="R"')
  expect(generic).not.toContain('class="spoken"')
  expect(chooser({}, [mana(7)])).toContain('Use Heart of Ramos (Red)')
  const legacy = chooser({ 7: { text: '{R}: Add one mana of any color.' } }, [mana(7)])
  expect(legacy).toContain('. (Red)')
  expect(legacy).not.toContain('class="spoken"')
})

test('different colors remain explicit on groups and separate buttons', () => {
  const abilities = {
    7: { text: 'Add {R}.', tapsSource: true },
    8: { text: 'Add {G}.', tapsSource: true },
  }
  const separate = chooser(abilities, [mana(7), mana(8, [ManaColor.Green])])
  expect(separate).toContain('. (Red)')
  expect(separate).toContain('. (Green)')
  expect(separate).not.toContain('class="spoken"')
  const group = chooser(abilities, [mana(7, [ManaColor.Red, ManaColor.Green])])
  expect(group).toContain('<fieldset>')
  expect(group).toContain('aria-label="{T}: Add {R}. (Red)"')
  expect(group).toContain('aria-label="{T}: Add {R}. (Green)"')
})
