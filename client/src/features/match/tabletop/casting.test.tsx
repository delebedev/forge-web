import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionType } from '@engine/generated/gre'
import type { CardView, LegalAction } from '@engine/state/gre-view-types'
import { midgameBoard } from '../catalogue/fixtures'
import { card } from './cards'
import { CastSheet, offeredVersions, offerOf } from './casting'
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

test('each face in the casting menu is drawn in its own colour', () => {
  const base = { ...midgameBoard().battlefield[0]!, grpId: 1 }
  const face = (grpId: number, name: string, typeLine: string, manaCost: string) => ({
    grpId,
    name,
    typeLine,
    manaCost,
    powerToughness: '',
    rulesText: '',
    imageUrl: '',
  })
  const frames = (view: Partial<CardView>, ...actions: Array<[ActionType, number?]>) => {
    const source = card({ ...base, ...view })
    const offers = actions.map(([actionType, grpId = 1]) =>
      offerOf({
        actionType,
        instanceId: source.id,
        grpId,
        cardName: source.name,
        label: `Cast ${source.name}`,
      } as LegalAction),
    )
    return offeredVersions({ card: source, offers, close: () => {} }).map(({ face }) => [
      face.name,
      face.frame,
      face.material,
    ])
  }
  const { Cast, CastMdfc, PlayMdfc } = ActionType
  const blue: Partial<CardView> = {
    typeLine: 'Creature — Merfolk Wizard',
    manaCost: '{2}{U}{U}',
    colors: ['U'],
    faceLayout: 'Modal',
  }

  const sonata = face(2, 'Flamethrower Sonata', 'Sorcery', '{1}{R}')
  const sculptor = { ...blue, name: 'Torrent Sculptor', linkedFaces: [sonata] }
  expect(frames(sculptor, [Cast], [CastMdfc])).toEqual([
    ['Torrent Sculptor', 'blue', 'ordinary'],
    ['Flamethrower Sonata', 'red', 'ordinary'],
  ])

  // A land back face has no colour and takes the land frame, as it does once played.
  const skyfalls = face(2, 'Umara Skyfalls', 'Land', '')
  const wizard = { ...blue, name: 'Umara Wizard', linkedFaces: [skyfalls] }
  expect(frames(wizard, [Cast], [PlayMdfc])).toEqual([
    ['Umara Wizard', 'blue', 'ordinary'],
    ['Umara Skyfalls', 'colorless', 'land'],
  ])

  // Each half is offered under its own id, and the fused cast under the whole card's.
  const halves = [face(2, 'Alive', 'Sorcery', '{3}{G}'), face(3, 'Well', 'Sorcery', '{W}')]
  const split: Partial<CardView> = {
    name: 'Alive // Well',
    typeLine: 'Sorcery',
    manaCost: '{3}{G} // {W}',
    colors: ['W', 'G'],
    faceLayout: 'Split',
    linkedFaces: halves,
  }
  expect(frames(split, [Cast, 2], [Cast, 3], [Cast])).toEqual([
    ['Alive', 'green', 'ordinary'],
    ['Well', 'white', 'ordinary'],
    ['Alive // Well', 'multicolor', 'ordinary'],
  ])

  // The face the object shows keeps the object's current colour, here changed to black.
  const quest = face(2, 'Fetch Quest', 'Sorcery — Adventure', '{5}{G}{G}')
  const familiar: Partial<CardView> = {
    name: 'Bramble Familiar',
    typeLine: 'Creature — Elemental Raccoon',
    manaCost: '{1}{G}',
    colors: ['B'],
    faceLayout: 'Adventure',
    linkedFaces: [quest],
  }
  expect(frames(familiar, [Cast])).toEqual([['Bramble Familiar', 'black', 'ordinary']])
})

test('a loyalty choice shows its cost once and sends the exact offer', () => {
  const source = card({
    ...midgameBoard().battlefield[0]!,
    name: 'Liliana of the Veil',
    typeLine: 'Legendary Planeswalker — Liliana',
    rulesText: '[+1]: Each player discards a card.\n[−2]: Target player sacrifices a creature.',
  })
  const offers = ['+1: Each player discards a card.', 'Target player sacrifices a creature.'].map(
    (text, i) =>
      offerOf({
        cardName: source.name,
        label: source.name + ' — ' + text,
        actionType: ActionType.Activate,
        instanceId: source.id,
        abilityGrpId: i + 1,
      } as LegalAction),
  )
  const sent: (string | undefined)[] = []
  const versions = offeredVersions({ card: source, offers, close: (key) => sent.push(key) })
  expect(
    versions.map(({ title, face }) => [title, face.layout === 'ordinary' && face.rulesText]),
  ).toEqual([
    ['+1', 'Each player discards a card.'],
    ['−2', 'Target player sacrifices a creature.'],
  ])
  versions[1].choose()
  expect(sent).toEqual([offers[1].key])
})
