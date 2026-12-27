import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionType } from '@engine/generated/gre'
import { legalActionKey, type CardView, type LegalAction } from '@engine/state/gre-view-types'
import { midgameBoard } from '../catalogue/fixtures'
import { card, type Card } from './cards'
import { requiresMenu } from './pieces'
import type { Scene } from './projection'
import { CastSheet, loyaltyVersions, offeredVersions, offerOf } from './casting'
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

test('an Adventure with a parent group id shows the spell and sends the original offer', () => {
  const source = card({
    ...midgameBoard().battlefield[0]!,
    grpId: 1,
    name: 'Bonecrusher Giant',
    typeLine: 'Creature — Giant',
    manaCost: '{2}{R}',
    faceLayout: 'Adventure',
    linkedFaces: [
      {
        grpId: 2,
        name: 'Stomp',
        typeLine: 'Instant — Adventure',
        manaCost: '{1}{R}',
        powerToughness: '',
        rulesText: '',
        imageUrl: '',
      },
    ],
  })
  const actionOf = (actionType: ActionType, label: string, manaCost: string) =>
    ({
      actionType,
      instanceId: source.id,
      grpId: source.view.grpId,
      cardName: source.name,
      label,
      manaCost,
    }) as LegalAction
  const creature = actionOf(ActionType.Cast, 'Cast Bonecrusher Giant', '{2}{R}')
  const adventure = actionOf(
    ActionType.CastAdventure,
    'Cast Bonecrusher Giant (Adventure)',
    '{1}{R}',
  )
  const sent: (string | undefined)[] = []
  const menu = {
    card: source,
    offers: [offerOf(creature), offerOf(adventure)],
    close: (key?: string) => sent.push(key),
  }
  const versions = offeredVersions(menu)
  expect(versions.map(({ face }) => face.name)).toEqual(['Stomp', 'Bonecrusher Giant'])
  versions.forEach(({ choose }) => choose())
  expect(sent).toEqual([legalActionKey(adventure), legalActionKey(creature)])
  const html = renderToStaticMarkup(<CastSheet source={source} menu={menu} />)
  expect(
    [...html.matchAll(/class="cast-version" aria-label="([^"]+)"/g)].map(([, name]) => name),
  ).toEqual(['Cast Stomp (Adventure) · {1}{R}', 'Cast Bonecrusher Giant · {2}{R}'])
})

const JACE = card({
  ...midgameBoard().battlefield[0]!,
  name: 'Jace',
  typeLine: 'Token Legendary Planeswalker — Jace',
  rulesText: '[−1]: Surveil 1.\n[−3]: Draw a card.',
  counters: [{ type: 7, name: 'Loyalty', count: 2 }],
})
const SURVEIL =
  'Surveil 1. (Look at the top card of your library. You may put it into your graveyard.)'

function loyaltyChoice(source: Card, abilities: string[]) {
  const offers = abilities.map((text, i) =>
    offerOf({
      cardName: source.name,
      label: source.name + ' — ' + text,
      actionType: ActionType.Activate,
      instanceId: source.id,
      abilityGrpId: i + 1,
    } as LegalAction),
  )
  const html = renderToStaticMarkup(
    <CastSheet source={source} menu={{ card: source, offers, close: () => {} }} />,
  )
  return {
    layout: /data-beside|cast-effect/.test(html) ? 'side panel' : 'comparison',
    rows: [...html.matchAll(/<button type="button" class="cast-version"(.*?)<\/button>/gs)].map(
      ([, row]) => ({
        cost: /class="cast-label"><span>(.*?)<\/span>/.exec(row!)?.[1],
        state: /class="unavailable">(.*?)</.exec(row!)?.[1] ?? 'offered',
        disabled: / disabled=""/.test(row!),
      }),
    ),
  }
}

test('a loyalty choice compares every ability with its cost', () => {
  // The offer spells out the reminder; the card does not.
  expect(loyaltyChoice(JACE, [SURVEIL])).toEqual({
    layout: 'comparison',
    rows: [
      { cost: '−1', state: 'offered', disabled: false },
      { cost: '−3', state: 'Loyalty is 2', disabled: true },
    ],
  })
  const { rows } = loyaltyChoice(
    { ...JACE, face: { ...JACE.face, loyalty: '3' } as Card['face'] },
    ['−1: ' + SURVEIL],
  )
  expect(rows[1]).toEqual({ cost: '−3', state: 'Unavailable', disabled: true })
})

test('a loyalty ability that also costs mana says so in its name', () => {
  const offer = offerOf({
    cardName: JACE.name,
    label: JACE.name + ' — ' + SURVEIL,
    actionType: ActionType.Activate,
    instanceId: JACE.id,
    abilityGrpId: 1,
    manaCost: '{1}',
  } as LegalAction)
  const html = renderToStaticMarkup(
    <CastSheet source={JACE} menu={{ card: JACE, offers: [offer], close: () => {} }} />,
  )
  expect(html).toContain('aria-label="−1: Surveil 1. · {1}"')
})

test('an ability the card does not print keeps the list of offers', () => {
  const { layout, rows } = loyaltyChoice(JACE, [SURVEIL, 'Untap target land.'])
  expect(layout).toBe('side panel')
  expect(rows.map(({ cost }) => cost)).toEqual(['−1', 'Activate'])
})

test('one loyalty ability asks first, also when the planeswalker is a creature', () => {
  const none = { ownSupports: [], blockers: [] } as unknown as Scene
  const mine = [{ ...JACE, pileIds: undefined }]
  expect(requiresMenu({ ...none, ownSupports: mine }, JACE, 1)).toBe(true)
  expect(requiresMenu({ ...none, blockers: mine }, JACE, 1)).toBe(true)
  expect(requiresMenu(none, JACE, 1)).toBe(false)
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
  const versions = loyaltyVersions({ card: source, offers, close: (key) => sent.push(key) })!
  expect(
    versions.map(({ title, face }) => [title, face.layout === 'ordinary' && face.rulesText]),
  ).toEqual([
    ['+1', 'Each player discards a card.'],
    ['−2', 'Target player sacrifices a creature.'],
  ])
  versions[1].choose()
  expect(sent).toEqual([offers[1].key])
})
