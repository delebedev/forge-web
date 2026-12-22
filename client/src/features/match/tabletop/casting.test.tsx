import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionType } from '@engine/generated/gre'
import type { LegalAction } from '@engine/state/gre-view-types'
import { midgameBoard } from '../catalogue/fixtures'
import { card } from './cards'
import { CastSheet, offerOf } from './casting'
import { Cost } from './mana'

test('two ways to turn a card face up show their costs as mana symbols', () => {
  const source = card(midgameBoard().battlefield[0]!)
  const offers = [
    ['{1}{R}{R}{R}', ''],
    ['{R}{R}', ' (Morph)'],
  ].map(([manaCost, keyword], i) =>
    offerOf({
      actionType: ActionType.SpecialTurnFaceUp,
      instanceId: source.id,
      alternativeGrpId: i + 1,
      cardName: 'Blistering Firecat',
      label: `Turn Blistering Firecat face up ${manaCost}${keyword}`,
      manaCost,
    } as LegalAction),
  )
  const html = renderToStaticMarkup(
    <CastSheet source={source} menu={{ card: source, offers, close: () => {} }} />,
  )
  const labels = [...html.matchAll(/class="cast-label">(.*?)<div/g)].map(([, label]) => label!)
  expect(labels).toHaveLength(2)
  expect(labels.map((label) => label.match(/aria-label="R"/g)?.length)).toEqual([3, 2])
  for (const label of labels) {
    expect(label).toContain('Turn Blistering Firecat face up ')
    expect(label).not.toContain('{')
  }
})

test('a symbol without a glyph stays readable beside the ones that have one', () => {
  for (const text of ['{1}{G}{G/W/P}{W}', 'Cast for {1}{G}{G/W/P}{W}']) {
    const html = renderToStaticMarkup(<Cost text={text} />)
    expect(html.match(/<i /g)).toHaveLength(3)
    expect(html).toContain('{G/W/P}')
  }
})
