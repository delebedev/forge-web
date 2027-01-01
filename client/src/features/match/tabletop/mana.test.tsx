import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionType, ManaColor } from '@engine/generated/gre'
import type { LegalAction } from '@engine/state/gre-view-types'
import { midgameBoard } from '../catalogue/fixtures'
import { card } from './cards'
import { offerOf } from './casting'
import { ManaAbilities } from './mana'

const board = midgameBoard()
const source = card({ ...board.battlefield[0]!, name: 'Heart of Ramos' })

function mana(abilityGrpId: number, fields: Partial<LegalAction> = {}) {
  return offerOf({
    ...board.legalActions[0]!,
    actionType: ActionType.ActivateMana,
    instanceId: source.id,
    cardName: source.name,
    abilityGrpId,
    hasAlternativeCost: false,
    onlyManaColor: ManaColor.Red,
    ...fields,
  })
}

function chooser(...offers: ReturnType<typeof mana>[]) {
  return renderToStaticMarkup(<ManaAbilities menu={{ card: source, offers, close: () => {} }} />)
}

test('the visible color suffix is redundant when both effects show the one offered output', () => {
  const html = chooser(
    mana(8, { abilityText: 'Sacrifice this permanent: Add {R}.', manaEffectText: 'Add {R}.' }),
    mana(7, { abilityText: '{T}: Add {R}.', manaEffectText: 'Add {R}.' }),
  )
  expect(html).toContain('Sacrifice this permanent')
  expect(html).toContain('aria-label="T"')
  expect(html).toContain('data-ability-grp-id="7"')
  expect(html).toContain('data-ability-grp-id="8"')
  expect(html.match(/class="spoken"> \(Red\)<\/span>/g)).toHaveLength(2)
})

test('a red fee and a legacy full description cannot stand in for a generic effect’s output', () => {
  const effect = 'Add one mana of any color.'
  const generic = chooser(
    mana(7, {
      abilityText: '{T}: ' + effect,
      manaEffectText: effect,
      manaCost: '{R}',
    }),
  )
  expect(generic).toContain('. (Red)')
  expect(generic).toContain('aria-label="R"')
  expect(generic).not.toContain('class="spoken"')
  expect(chooser(mana(7))).toContain('Use Heart of Ramos (Red)')
  const legacy = chooser(mana(7, { abilityText: '{R}: ' + effect }))
  expect(legacy).toContain('. (Red)')
  expect(legacy).not.toContain('class="spoken"')
})

test('different colors remain explicit on groups and separate buttons', () => {
  const red = { abilityText: '{T}: Add {R}.', manaEffectText: 'Add {R}.' }
  const separate = chooser(
    mana(7, red),
    mana(8, {
      abilityText: '{T}: Add {G}.',
      manaEffectText: 'Add {G}.',
      onlyManaColor: ManaColor.Green,
    }),
  )
  expect(separate).toContain('. (Red)')
  expect(separate).toContain('. (Green)')
  expect(separate).not.toContain('class="spoken"')
  const group = chooser(
    mana(7, { ...red, onlyManaColor: undefined, manaColor: ManaColor.Red }),
    mana(7, { ...red, onlyManaColor: undefined, manaColor: ManaColor.Green }),
  )
  expect(group).toContain('<fieldset>')
  expect(group).toContain('aria-label="{T}: Add {R}. (Red)"')
  expect(group).toContain('aria-label="{T}: Add {R}. (Green)"')
})
