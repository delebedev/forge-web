import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ActionType,
  CastingTimeOptionType as Option,
  ManaColor,
  ZoneType,
} from '@engine/generated/gre'
import { castingOptionCandidateView } from '@engine/state/gre-view'
import type { CastingPromptView } from '@engine/state/gre-prompt-types'
import { legalActionKey, type CardView, type LegalAction } from '@engine/state/gre-view-types'
import { midgameBoard } from '../catalogue/fixtures'
import { handFace, card, type Card } from './cards'
import { requiresMenu } from './pieces'
import type { Scene } from './projection'
import { CastSheet, loyaltyVersions, offeredVersions, offerOf } from './casting'
import { Cost } from './mana'
import { CastingPrompt } from '../prompts/CastingPrompt'

test('supported cast comparison keeps full rules beside exact surcharge and read-only deltas', () => {
  const text =
    'Kicker {4}\nDeal 2 damage to any target. If this spell was kicked, deal 4 damage instead.'
  const source = card({ ...midgameBoard().battlefield[0]!, typeLine: 'Instant', rulesText: text })
  const option = {
    interactionKey: 5,
    grpId: 7,
    abilityGrpId: 0,
    minSelect: 0,
    maxSelect: 0,
    selectionPayable: true,
    manaColors: [],
    selectedManaColor: null,
    modalOptions: [],
    selectNOptions: [],
  }
  const offered: CastingPromptView = {
    kind: 'castingOptions',
    interactionKey: 5,
    message: 'Choose a cast',
    canCancel: true,
    castingOptions: [
      {
        ...option,
        ctoId: 1,
        optionType: Option.Kicker,
        label: 'Kicker – {4}',
        effect: { sourceId: source.id, damage: 4, scry: 0 },
      },
      {
        ...option,
        ctoId: 0,
        optionType: Option.Done,
        label: 'Done',
        effect: { sourceId: source.id, damage: 2, scry: 0 },
      },
    ],
  }
  const live = renderToStaticMarkup(
    <CastSheet source={source} cast={{ view: offered, controls: null, note: () => {} }} />,
  )
  expect(live).toContain('No added cost')
  expect(live).toContain('data-cast-effect="">4 damage')
  expect(live).toContain('data-cast-effect="">2 damage')
  expect(live.split('If this spell was kicked, deal 4 damage instead.')).toHaveLength(3)
  const replay = renderToStaticMarkup(
    <CastingPrompt view={offered} controls={null} cards={[source.view]} />,
  )
  expect(replay).toContain('data-cast-effect="">4 damage')
  expect(replay).toContain('data-cto-id="1"')
  expect(replay).toContain('disabled=""')
  const fallback = renderToStaticMarkup(
    <CastSheet
      source={source}
      cast={{
        view: {
          ...offered,
          castingOptions: offered.castingOptions.map((candidate) => ({
            ...candidate,
            effect: undefined,
          })),
        },
        controls: null,
        note: () => {},
      }}
    />,
  )
  expect(fallback).not.toContain('data-cast-effect')
  expect(fallback.split('If this spell was kicked, deal 4 damage instead.')).toHaveLength(3)
})

test('a pure payment choice keeps whole labels and preserves both offered ids', () => {
  const rules =
    'As an additional cost to cast this spell, sacrifice an artifact or discard a card.\nDraw two cards.'
  const source = card({
    ...midgameBoard().battlefield[0]!,
    name: 'Demand Answers',
    typeLine: 'Instant',
    rulesText: rules,
  })
  const view: CastingPromptView = {
    kind: 'castingOptions',
    interactionKey: 5,
    message: 'Choose an additional cost',
    canCancel: true,
    castingOptions: [
      {
        interactionKey: 5,
        ctoId: 2,
        optionType: Option.ChooseOrCost,
        grpId: 7,
        abilityGrpId: 0,
        label: 'Choose an additional cost',
        minSelect: 1,
        maxSelect: 1,
        selectionPayable: true,
        manaColors: [],
        selectedManaColor: null,
        modalOptions: [],
        selectNOptions: [
          { id: 1, label: 'Draw two cards. (Additional cost: Sacrifice an artifact)' },
          { id: 2, label: 'Draw two cards. (Additional cost: Discard a card)' },
        ],
      },
    ],
  }
  const live = renderToStaticMarkup(
    <CastSheet source={source} cast={{ view, controls: null, note: () => {} }} />,
  )
  expect(live).toContain(`data-card-rules="">${rules}`)
  expect(live).toMatch(
    /data-cto-id="2"[^>]+data-choice-id="1">Draw two cards\. \(Additional cost: Sacrifice an artifact\)/,
  )
  expect(live).toMatch(
    /data-cto-id="2"[^>]+data-choice-id="2">Draw two cards\. \(Additional cost: Discard a card\)/,
  )
})

test('modal titles and live surcharges survive an em dash or mana in the effect', () => {
  const source = card(midgameBoard().battlefield[0]!)
  const effect = 'Create a token — it has “Add {R}.”'
  const option = castingOptionCandidateView(
    {
      ctoId: 2,
      affectedId: source.id,
      castingTimeOptionType: Option.Modal,
      modalReq: {
        minSel: 1,
        modalOptions: [
          { grpId: 7, modeCost: [{ manaCost: { color: [ManaColor.Red], count: 1 } }] },
          { grpId: 8 },
          { grpId: 9 },
        ],
      },
    },
    {
      objects: new Map([[source.id, { instanceId: source.id, grpId: 42 }]]),
      players: new Map(),
      zones: new Map(),
    },
    new Map([
      [
        42,
        {
          grpId: 42,
          abilities: {
            7: { text: effect, modeTitle: 'Greater' },
            8: { text: 'Repeat — then draw.' },
          },
        },
      ],
    ]),
  )!
  const view: CastingPromptView = {
    kind: 'castingOptions',
    message: 'Choose a mode',
    interactionKey: 5,
    castingOptions: [option],
  }
  const html = renderToStaticMarkup(
    <CastSheet source={source} cast={{ view, controls: null, note: () => {} }} />,
  )
  expect(html).toMatch(
    /aria-label="Greater — Create a token — it has “Add \{R\}\.” · Additional cost \{R\}"[^>]+data-grp-id="7"/,
  )
  expect(html).toMatch(/aria-label="Repeat — then draw\."[^>]+data-grp-id="8"/)
  expect(html).toMatch(/aria-label="Third choice"[^>]+data-grp-id="9"/)
  expect(html).toMatch(/data-card-rules[^>]+><div><span>Create a token — it has “Add /)
  const replay = renderToStaticMarkup(<CastingPrompt view={view} controls={null} />)
  expect(replay).toContain('Additional cost {R}')
})

test('one optional mode has a way to choose none; one required mode has not', () => {
  const source = card(midgameBoard().battlefield[0]!)
  const sheet = (minSelect: number) => {
    const view: CastingPromptView = {
      kind: 'castingOptions',
      interactionKey: 5,
      message: 'Choose a mode',
      canCancel: false,
      castingOptions: [
        {
          interactionKey: 5,
          ctoId: 2,
          optionType: Option.Modal,
          grpId: 7,
          abilityGrpId: 0,
          label: 'Choose a mode',
          minSelect,
          maxSelect: 1,
          selectionPayable: true,
          manaColors: [],
          selectedManaColor: null,
          modalOptions: ['Return target spell.', 'Return target permanent.'].map(
            (label, index) => ({
              index,
              grpId: 801 + index,
              label,
              additionalCost: null,
              available: true,
              selectable: true,
              selected: false,
            }),
          ),
          selectNOptions: [],
        },
      ],
    }
    return [
      renderToStaticMarkup(
        <CastSheet source={source} cast={{ view, controls: null, note: () => {} }} />,
      ),
      renderToStaticMarkup(<CastingPrompt view={view} controls={null} />),
    ]
  }
  for (const html of sheet(0)) {
    expect(html).toContain('Choose no mode</button>')
  }
  for (const html of sheet(1)) {
    expect(html).not.toContain('Choose no mode')
  }
  expect(sheet(0)[0]).toContain('Choose up to one mode')
  expect(sheet(1)[0]).toContain('Choose one mode')
})

test('two ways to turn a card face up show their costs as mana symbols', () => {
  const source = card(midgameBoard().battlefield[0]!)
  const offers = [
    ['{1}{R}{R}{R}', ''],
    ['{R}{R}', 'Morph'],
  ].map(([manaCost, keyword], i) =>
    offerOf({
      actionType: ActionType.SpecialTurnFaceUp,
      instanceId: source.id,
      alternativeGrpId: i + 1,
      cardName: 'Blistering Firecat',
      keyword,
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
    const chosen: (string | undefined)[] = []
    const versions = offeredVersions({ card: source, offers, close: (key) => chosen.push(key) })
    for (const version of versions) {
      version.choose()
    }
    expect(chosen).toEqual(versions.map((v) => v.offer!.key))
    return versions.map(({ face }) => [face.name, face.frame, face.material])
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
  expect(frames(sculptor, [CastMdfc], [Cast])).toEqual([
    ['Torrent Sculptor', 'blue', 'ordinary'],
    ['Flamethrower Sonata', 'red', 'ordinary'],
  ])

  // A land back face has no colour and takes the land frame, as it does once played.
  const skyfalls = face(2, 'Umara Skyfalls', 'Land', '')
  const wizard = { ...blue, name: 'Umara Wizard', linkedFaces: [skyfalls] }
  expect(frames(wizard, [PlayMdfc], [Cast])).toEqual([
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
  expect(frames(split, [Cast], [Cast, 3], [Cast, 2])).toEqual([
    ['Alive', 'green', 'ordinary'],
    ['Well', 'white', 'ordinary'],
    ['Alive // Well', 'multicolor', 'ordinary'],
  ])

  const room = { ...split, typeLine: 'Enchantment — Room' }
  expect(
    frames(room, [ActionType.CastRightRoom], [ActionType.CastLeftRoom]).map(([name]) => name),
  ).toEqual(['Alive', 'Well'])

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
  const dragon = {
    ...familiar,
    name: 'Dragon',
    faceLayout: 'Omen',
    linkedFaces: [face(2, 'Storm', 'Instant — Omen', '{U}')],
  }
  expect(frames(dragon, [Cast], [ActionType.CastOmen]).map(([name]) => name)).toEqual([
    'Storm',
    'Dragon',
  ])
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

const OMNISCIENCE = 'You may cast spells from your hand without paying their mana costs.'

/** Dead // Gone in hand beside Omniscience: each half for mana and for free. */
function splitCardOffers() {
  const half = (grpId: number, cardName: string, more: Partial<LegalAction>) =>
    ({
      actionType: ActionType.Cast,
      instanceId: 10,
      grpId,
      cardName,
      label: `Cast ${cardName}`,
      ...more,
    }) as LegalAction
  const free = (cardName: string) => ({
    alternativeGrpId: 149,
    abilityGrpId: 700,
    label: `Cast ${cardName} (Alt cost)`,
    grantedBy: 'Omniscience',
    abilityText: OMNISCIENCE,
  })
  return [
    half(901, 'Dead', { manaCost: '{R}' }),
    half(901, 'Dead', free('Dead')),
    half(902, 'Gone', { manaCost: '{2}{R}' }),
    half(902, 'Gone', free('Gone')),
  ]
}

function splitCardChoices(actions: LegalAction[]) {
  const linked = (grpId: number, name: string, manaCost: string) => ({
    grpId,
    name,
    manaCost,
    typeLine: 'Instant',
    powerToughness: '',
    rulesText: '',
  })
  const source = card({
    ...midgameBoard().battlefield[0]!,
    grpId: 900,
    name: 'Dead // Gone',
    typeLine: 'Instant',
    faceLayout: 'Split',
    linkedFaces: [linked(901, 'Dead', '{R}'), linked(902, 'Gone', '{2}{R}')],
  })
  const menu = {
    card: source,
    offers: actions.map((action) => offerOf(action)),
    close: () => {},
  }
  const html = renderToStaticMarkup(<CastSheet source={source} menu={menu} />)
  return [...html.matchAll(/<button type="button" class="cast-version"(.*?)<\/button>/gs)].map(
    ([, row]) => ({
      name: /aria-label="([^"]*)"/.exec(row!)![1]!,
      key: /data-action-key="([^"]*)"/.exec(row!)![1]!,
      seen: /class="cast-label"><span>(.*?)<\/span>/.exec(row!)![1]!,
      reason: /data-cast-reason="">(.*?)<\/span>/.exec(row!)?.[1],
    }),
  )
}

test('each way to cast a split card beside Omniscience reads differently, in any order', () => {
  const offers = splitCardOffers()
  for (const actions of [offers, [...offers.slice(2), ...offers.slice(0, 2)]]) {
    expect(splitCardChoices(actions).map((row) => row.key)).toEqual(
      offers.map((a) => legalActionKey(a)),
    )
    expect(splitCardChoices(actions).map(({ name, seen, reason }) => [name, seen, reason])).toEqual(
      [
        ['Cast Dead · {R}', 'Dead', undefined],
        [`Cast Dead (Omniscience) · ${OMNISCIENCE}`, 'Dead · Omniscience', OMNISCIENCE],
        ['Cast Gone · {2}{R}', 'Gone', undefined],
        [`Cast Gone (Omniscience) · ${OMNISCIENCE}`, 'Gone · Omniscience', OMNISCIENCE],
      ],
    )
  }
})

test('the words of a label decide nothing in the choice', () => {
  const offers = splitCardOffers()
  const reworded = offers.map((action) => ({ ...action, label: 'Zagraj {9} (Alt)' }))
  expect(splitCardChoices(reworded)).toEqual(splitCardChoices(offers))
  expect(reworded.map((action) => offerOf(action).title)).toEqual(
    offers.map((action) => offerOf(action).title),
  )
})

const JACE = card({
  ...midgameBoard().battlefield[0]!,
  name: 'Jace',
  typeLine: 'Token Legendary Planeswalker — Jace',
  rulesText: '[−1]: Surveil 1.\n[−3]: Draw a card.',
  counters: [{ type: 7, name: 'Loyalty', count: 2 }],
  loyaltyAbilities: [
    { grpId: 1, cost: '−1', text: 'Surveil 1.' },
    { grpId: 2, cost: '−3', text: 'Draw a card.' },
  ],
})
const SURVEIL =
  'Surveil 1. (Look at the top card of your library. You may put it into your graveyard.)'

function loyaltyChoice(source: Card, abilities: string[]) {
  const offers = abilities.map((text, i) =>
    offerOf({
      cardName: source.name,
      abilityText: text,
      actionType: ActionType.Activate,
      instanceId: source.id,
      abilityGrpId: i === 0 ? 1 : 55,
      ...(i === 0 && { loyaltyCost: '−1' }),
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
  // The offer spells out the reminder. Comparison uses the definition ID.
  expect(loyaltyChoice(JACE, [SURVEIL])).toEqual({
    layout: 'comparison',
    rows: [
      { cost: '−1', state: 'offered', disabled: false },
      { cost: '−3', state: 'Unavailable', disabled: true },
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
    abilityText: SURVEIL,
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

test('loyalty choices follow definition IDs and keep reversed offers bound to their exact keys', () => {
  const source = card({
    ...JACE.view,
    loyaltyAbilities: [
      { grpId: 9, cost: '+1', text: 'Surveil 1.' },
      { grpId: 7, cost: '−X', text: 'Surveil 1.' },
      { grpId: 8, cost: '−3', text: 'Draw a card.' },
    ],
  })
  const offers = [7, 9].map((abilityGrpId) =>
    offerOf({
      actionType: ActionType.Activate,
      instanceId: source.id,
      cardName: source.name,
      abilityGrpId,
      abilityText: 'Surveil 1.',
    } as LegalAction),
  )
  const sent: (string | undefined)[] = []
  const rows = loyaltyVersions({ card: source, offers, close: (key) => sent.push(key) })
  expect(rows?.map(({ title, unavailable }) => [title, unavailable])).toEqual([
    ['+1', undefined],
    ['−X', undefined],
    ['−3', true],
  ])
  for (const row of rows ?? []) {
    row.choose()
  }
  expect(sent).toEqual([offers[1]!.key, offers[0]!.key])
})

test('one loyalty ability asks first, also when the planeswalker is a creature', () => {
  const none = { ownSupports: [], blockers: [] } as unknown as Scene
  const mine = [{ ...JACE, pileIds: undefined }]
  const offered = [
    offerOf({
      ...midgameBoard().legalActions[0]!,
      actionType: ActionType.Activate,
      zoneType: ZoneType.Battlefield,
    }),
  ]
  expect(requiresMenu({ ...none, ownSupports: mine }, JACE, offered)).toBe(true)
  expect(requiresMenu({ ...none, blockers: mine }, JACE, offered)).toBe(true)
  expect(requiresMenu(none, JACE, offered)).toBe(false)
})

test('a single hand ability opens the chooser while a play or cast stays direct', () => {
  const scene = { ownSupports: [], blockers: [] } as unknown as Scene
  const board = midgameBoard()
  const source = card(board.hand[0]!)
  const choose = (actionType: ActionType) =>
    requiresMenu(scene, source, [
      offerOf({ ...board.legalActions[0]!, actionType, zoneType: ZoneType.Hand }),
    ])
  expect(choose(ActionType.Activate)).toBe(true)
  expect(choose(ActionType.ActivateMana)).toBe(true)
  expect(choose(ActionType.Play)).toBe(false)
  expect(choose(ActionType.PlayMdfc)).toBe(false)
  expect(choose(ActionType.Cast)).toBe(false)
  expect(choose(ActionType.CastAdventure)).toBe(false)
})

test('a granted keyword keeps its rules beside the offered price', () => {
  const source = card(midgameBoard().hand[0]!)
  const reminder = '{R}, Discard this card: Draw a card.'
  const offer = offerOf({
    actionType: ActionType.Activate,
    instanceId: source.id,
    cardName: source.name,
    abilityText: 'Cycling {U}',
    activationDescription: reminder,
    zoneType: ZoneType.Hand,
    costInText: true,
    manaCost: '{U}',
  } as LegalAction)
  const [choice] = offeredVersions({ card: source, offers: [offer], close: () => {} })
  expect(choice?.title).toBe('Cycling {U}')
  expect(choice?.label).toBe(source.name + ' — Cycling {U}')
  expect(choice?.face).toMatchObject({ rulesText: reminder })
})

test('Ninjutsu on a planeswalker in hand is not labelled a loyalty ability', () => {
  const source = card({
    ...JACE.view,
    name: 'Kaito, Bane of Nightmares',
    typeLine: 'Legendary Planeswalker — Kaito',
    rulesText: 'Ninjutsu {1}{U}{B}\n[+1]: You get an emblem.',
  })
  const offer = offerOf({
    actionType: ActionType.Activate,
    instanceId: source.id,
    cardName: source.name,
    abilityText: 'Ninjutsu {1}{U}{B}',
    zoneType: ZoneType.Hand,
  } as LegalAction)
  const html = renderToStaticMarkup(
    <CastSheet source={source} menu={{ card: source, offers: [offer], close: () => {} }} />,
  )
  expect(html).toContain('Choose one')
  expect(html).not.toContain('Activate a loyalty ability')
  expect(html).toContain('Ninjutsu')
})

test('missing definition metadata keeps offered actions without guessing loyalty costs', () => {
  const source = card({ ...JACE.view, loyaltyAbilities: undefined })
  const offers = ['−1: Surveil 1.', 'Draw a card.'].map((abilityText, i) =>
    offerOf({
      cardName: source.name,
      abilityText,
      actionType: ActionType.Activate,
      instanceId: source.id,
      abilityGrpId: i + 1,
    } as LegalAction),
  )
  const sent: (string | undefined)[] = []
  const menu = { card: source, offers, close: (key?: string) => sent.push(key) }
  expect(loyaltyVersions(menu)).toBeNull()
  const versions = offeredVersions(menu)
  expect(versions.map(({ title }) => title)).toEqual(['Activate', 'Activate'])
  versions[1].choose()
  expect(sent).toEqual([offers[1].key])
})

test('a cast uses the reverse illustration as a unit or borrows the entire front', () => {
  const front = { imageUrl: 'front.jpg', artist: 'Front painter' }
  const reverse = (artwork?: CardView['artwork']) => {
    const source = card({
      ...midgameBoard().battlefield[0]!,
      grpId: 1,
      name: 'Front',
      faceLayout: 'Modal',
      artwork: front,
      linkedFaces: [
        {
          grpId: 2,
          name: 'Back',
          typeLine: 'Instant',
          manaCost: '{U}',
          rulesText: 'Draw.',
          powerToughness: '',
          artwork,
        },
      ],
    })
    const offer = offerOf({
      actionType: ActionType.CastMdfc,
      instanceId: source.id,
      grpId: 2,
      cardName: 'Back',
      label: 'Cast Back',
    } as LegalAction)
    return offeredVersions({ card: source, offers: [offer], close: () => {} })[0]!.face.artwork
  }
  expect(reverse()).toEqual(front)
  expect(reverse({ imageUrl: 'back.jpg' })).toEqual({ imageUrl: 'back.jpg' })
})

test('outside tiles and choices match the cast with a projected face or a parent id', () => {
  const view = midgameBoard().battlefield[0]!
  const side = (name: string, typeLine: string, grpId: number) => ({
    name,
    typeLine,
    grpId,
    rulesText: name + ' rules',
    manaCost: '',
    powerToughness: '',
  })
  const dragon = side('Riling Dawnbreaker', 'Creature — Dragon', 1)
  const roar = side('Signaling Roar', 'Sorcery — Omen', 2)
  const fury = side("Kazuul's Fury", 'Instant', 3)
  const cliffs = side("Kazuul's Cliffs", 'Land', 4)
  const halvar = side('Halvar, God of Battle', 'Legendary Creature — God', 5)
  const sword = side('Sword of the Realms', 'Legendary Artifact — Equipment', 6)
  const sent: (string | undefined)[] = []
  for (const [faceLayout, front, back, actionType] of [
    ['Modal', halvar, sword, ActionType.CastMdfc],
    ['Modal', fury, cliffs, ActionType.PlayMdfc],
    ['Omen', dragon, roar, ActionType.CastOmen],
  ] as const) {
    const main = card({ ...view, ...front, faceLayout, linkedFaces: [back] })
    const make = (c: Card, type: ActionType) =>
      offerOf(
        {
          actionType: type,
          grpId: c.view.grpId,
          instanceId: c.id,
          cardName: c.name,
          label: c.name,
        } as LegalAction,
        c.face,
      )
    const commander = actionType === ActionType.CastMdfc
    const projected = commander
      ? main
      : card({ ...view, ...back, faceLayout, linkedFaces: [front] })
    const offer = make(projected, actionType)
    const source = {
      ...projected,
      outsideActions: [offer.action],
      zone: commander ? 'Command zone' : 'Exile',
    }
    expect(handFace(source)).toMatchObject({ name: back.name, rulesText: back.rulesText })
    const offers = [offer, make(main, ActionType.Cast)]
    const versions = offeredVersions({ card: source, offers, close: (key) => sent.push(key) })
    const ordered = faceLayout === 'Modal' ? [offers[1]!, offer] : offers
    expect(versions.map((v) => v.face.name)).toEqual(
      faceLayout === 'Modal' ? [front.name, back.name] : [back.name, front.name],
    )
    versions.forEach((v) => v.choose())
    expect(sent.splice(0)).toEqual(ordered.map((o) => o.key))
  }
})
