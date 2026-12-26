import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardView } from '@engine/state/gre-view-types'
import { cardRulesPresentation } from './card-rules'
import {
  ComposedCardBody,
  cardBodyFromView,
  parsePlaneswalkerRulesText,
  parseProgressionRulesText,
  parseSagaRulesText,
  type OrdinaryCardBody,
  type SagaCardBody,
} from './ComposedCardBody'

const base = {
  manaCost: '{2}{W}',
  typeLine: 'Enchantment — Saga',
  imageUrl: 'https://cards.scryfall.io/normal/front/a/b/card.jpg',
  artist: 'An Artist',
  frame: 'white' as const,
  material: 'ordinary' as const,
  stateLabels: [],
}

test('renders a Saga as art crop with a chapter rail', () => {
  const card: SagaCardBody = {
    ...base,
    layout: 'saga',
    name: 'A Saga',
    reminderText: 'Add a lore counter.',
    chapters: [
      { label: 'I', text: 'First chapter.' },
      { label: 'II', text: 'Second chapter.' },
      { label: 'III', text: 'Third chapter.' },
    ],
  }

  const html = renderToStaticMarkup(<ComposedCardBody card={card} />)

  expect(html).toContain('data-layout="saga"')
  expect(html).toContain('/art_crop/front/a/b/card.jpg')
  expect(html).toContain('First chapter.')
  expect(html).toContain('>III<')
})

test('renders ordinary rules text, inline mana, and power/toughness', () => {
  const card: OrdinaryCardBody = {
    ...base,
    layout: 'ordinary',
    name: 'A Creature',
    typeLine: 'Creature — Elf Druid',
    rulesText: '{T}: Add {G}.',
    powerToughness: '1/1',
    frame: 'green',
  }

  const html = renderToStaticMarkup(<ComposedCardBody card={card} />)

  expect(html).toContain('data-layout="ordinary"')
  expect(html).toContain('aria-label="T"')
  expect(html).toContain('aria-label="G"')
  expect(html).toContain('1/1')
})

test('inspection distinguishes a power-only change and keeps full toughness', () => {
  const card: OrdinaryCardBody = {
    ...base,
    layout: 'ordinary',
    name: 'A creature',
    rulesText: '',
    powerToughness: '6/5',
    modifiedStats: 'power',
  }
  const html = renderToStaticMarkup(<ComposedCardBody card={card} />)
  expect(html).toContain('aria-label="6/5, Power modified"')
  expect(html).toContain('<span data-modified="true">6</span>/<span>5</span>')
})

test('draws a remembered choice above the rules text', () => {
  const card: OrdinaryCardBody = {
    ...base,
    layout: 'ordinary',
    name: 'Cavern of Souls',
    typeLine: 'Land',
    rulesText: 'As Cavern of Souls enters, choose a creature type.',
    chosenValues: [{ kind: 'type', label: 'Bear' }],
  }

  const html = renderToStaticMarkup(<ComposedCardBody card={card} />)

  expect(html).toContain('aria-label="Chosen type: Bear"')
  expect(html.indexOf('Chosen type: Bear')).toBeLessThan(html.indexOf('As Cavern of Souls'))
})

test('renders catalog set symbols and rarity while suppressing missing and hidden identities', () => {
  const card = view({ name: 'A Creature', typeLine: 'Creature — Elf Druid', setCode: ' DOM ' })
  for (const [rarity, cssClass, label] of [
    ['BasicLand', 'common', 'basic land'],
    ['Common', 'common', 'common'],
    ['Uncommon', 'uncommon', 'uncommon'],
    ['Rare', 'rare', 'rare'],
    ['MythicRare', 'mythic', 'mythic rare'],
    ['mythic', 'mythic', 'mythic rare'],
    ['Special', 'timeshifted', 'special'],
  ]) {
    const html = renderToStaticMarkup(
      <ComposedCardBody card={cardBodyFromView({ ...card, rarity })} />,
    )
    expect(html).toContain(`ss-dom ss-${cssClass}`)
    expect(html).toContain(`aria-label="Set DOM, ${label}"`)
  }
  for (const hidden of [
    { ...card, setCode: undefined },
    { ...card, setCode: 'dom ss-mythic' },
    { ...card, faceDown: true },
  ]) {
    expect(
      renderToStaticMarkup(<ComposedCardBody card={cardBodyFromView(hidden)} />),
    ).not.toContain('ss-dom')
  }
})

test('derives production Saga and affiliation models from card views', () => {
  const saga = view({
    name: 'A Saga',
    manaCost: '{1}{W}',
    typeLine: 'Enchantment — Saga',
    rulesText: '(Add a lore counter.)\\nI — First chapter.\\nII, III — Later chapters.',
  })
  const dualLand = view({
    name: 'Dual Land',
    typeLine: 'Land — Forest Island',
  })

  expect(cardBodyFromView(saga)).toMatchObject({
    layout: 'saga',
    frame: 'white',
    reminderText: '(Add a lore counter.)',
    chapters: [
      { label: 'I', text: 'First chapter.' },
      { label: 'II, III', text: 'Later chapters.' },
    ],
  })
  expect(cardBodyFromView(dualLand)).toMatchObject({ layout: 'ordinary', frame: 'multicolor' })
  expect(parseSagaRulesText('No chapter markers.').chapters).toEqual([])
})

test('derives each specialized layout from production card fields', () => {
  const linkedFaces = [
    {
      grpId: 2,
      name: 'Left',
      manaCost: '{R}',
      typeLine: 'Instant',
      rulesText: 'Left text.',
      powerToughness: '',
      imageUrl: '',
    },
    {
      grpId: 3,
      name: 'Right',
      manaCost: '{2}{R}',
      typeLine: 'Instant',
      rulesText: 'Right text.',
      powerToughness: '',
      imageUrl: '',
    },
  ]

  expect(
    cardBodyFromView(
      view({
        name: 'A Walker',
        typeLine: 'Legendary Planeswalker — Test',
        rulesText: '[+1]: Draw.\n[-2]: Destroy.',
        loyalty: '3',
      }),
    ),
  ).toMatchObject({ layout: 'planeswalker', loyalty: '3' })
  expect(
    cardBodyFromView(
      view({ name: 'A Battle', typeLine: 'Battle — Siege', defense: '4', rulesText: 'Fight.' }),
    ),
  ).toMatchObject({ layout: 'battle', defense: '4' })
  expect(
    cardBodyFromView(
      view({ name: 'Left // Right', typeLine: 'Instant', faceLayout: 'Split', linkedFaces }),
    ),
  ).toMatchObject({ layout: 'split', mode: 'Split' })
  expect(
    cardBodyFromView(
      view({
        name: 'Creature half',
        typeLine: 'Creature',
        faceLayout: 'Adventure',
        linkedFaces: [{ ...linkedFaces[0]!, grpId: 4, name: 'Adventure half' }],
      }),
    ),
  ).toMatchObject({
    layout: 'split',
    mode: 'Adventure',
    faces: [{ name: 'Creature half' }, { name: 'Adventure half' }],
  })
  expect(
    cardBodyFromView(
      view({
        name: 'Permanent half',
        typeLine: 'Enchantment',
        faceLayout: 'Omen',
        linkedFaces: [{ ...linkedFaces[0]!, grpId: 5, name: 'Omen half' }],
      }),
    ),
  ).toMatchObject({
    layout: 'split',
    mode: 'Omen',
    faces: [{ name: 'Permanent half' }, { name: 'Omen half' }],
  })
  expect(
    cardBodyFromView(
      view({ name: 'Front', typeLine: 'Creature', faceLayout: 'Transform', linkedFaces }),
    ),
  ).toMatchObject({ layout: 'two-faced' })
  expect(
    cardBodyFromView(
      view({ name: 'A Class', typeLine: 'Enchantment — Class', rulesText: '{2}: Level 2\nFly.' }),
    ),
  ).toMatchObject({ layout: 'progression', sections: [{ label: 'Level 2' }] })
  expect(
    cardBodyFromView(view({ name: 'Hidden', typeLine: 'Creature', faceDown: true })),
  ).toMatchObject({
    layout: 'face-down',
    name: 'Face-down card',
  })
})

test('shows the other face rules for transforming, modal, and battle cards on request', () => {
  const otherFace = {
    grpId: 9,
    name: 'Back Face',
    manaCost: '',
    typeLine: 'Creature — Insect',
    rulesText: 'Flying\\n{T}: Add {U}.',
    powerToughness: '3/2',
    imageUrl: '',
  }
  for (const [values, label] of [
    [{ typeLine: 'Creature — Human', faceLayout: 'Transform' }, 'Other face'],
    [{ typeLine: 'Sorcery', faceLayout: 'Modal' }, 'Other face'],
    [{ typeLine: 'Battle — Siege', faceLayout: 'Transform' }, 'Defeated face'],
  ] as const) {
    const card = cardBodyFromView(
      view({ name: 'Front Face', ...values, rulesText: 'Front text.', linkedFaces: [otherFace] }),
    )
    const inspected = renderToStaticMarkup(<ComposedCardBody card={card} showFaceRules />)
    const inHand = renderToStaticMarkup(<ComposedCardBody card={card} />)

    expect(inspected).toContain('Front text.')
    expect(inspected).toContain(`role="group" aria-label="${label}: Back Face"`)
    expect(inspected).toContain('Creature — Insect · 3/2')
    expect(inspected).toContain('Flying\n')
    expect(inspected).toContain('aria-label="U"')
    expect(inHand).toContain(`>${label}<`)
    expect(inHand).toContain('Back Face')
    expect(inHand).not.toContain('Flying')
    expect(inHand).not.toContain('role="group"')
  }
})

test('removes mechanic reminders from the other face rules', () => {
  const card = cardBodyFromView(
    view({
      name: 'Day Side',
      typeLine: 'Creature — Human Werewolf',
      faceLayout: 'Transform',
      rulesText:
        'Daybound (If a player casts no spells during their own turn, it becomes night next turn.)',
      linkedFaces: [
        {
          grpId: 9,
          name: 'Night Side',
          manaCost: '',
          typeLine: 'Creature — Werewolf',
          rulesText:
            'Trample\nNightbound (If a player casts at least two spells during their own turn, it becomes day next turn.)',
          mechanicHelp: [
            {
              keyword: 'Nightbound',
              title: 'Nightbound',
              description:
                'If a player casts at least two spells during their own turn, it becomes day next turn.',
            },
          ],
          powerToughness: '4/4',
          imageUrl: '',
        },
      ],
    }),
  )

  expect(card).toMatchObject({ layout: 'two-faced', reverseFaceRules: 'Trample\nNightbound' })
})

test('keeps only the cue when several other faces are linked', () => {
  const face = (grpId: number, name: string) => ({
    grpId,
    name,
    manaCost: '',
    typeLine: 'Creature',
    rulesText: `${name} text.`,
    powerToughness: '',
    imageUrl: '',
  })
  const card = cardBodyFromView(
    view({
      name: 'Base',
      typeLine: 'Creature',
      faceLayout: 'Specialize',
      rulesText: 'Base text.',
      linkedFaces: [face(2, 'White Side'), face(3, 'Blue Side')],
    }),
  )
  const html = renderToStaticMarkup(<ComposedCardBody card={card} showFaceRules />)

  expect(card).toMatchObject({ layout: 'two-faced', reverseFaceRules: '' })
  expect(html).toContain('White Side')
  expect(html).not.toContain('White Side text.')
})

test('a planeswalker keeps its static line in place among its loyalty abilities', () => {
  const narset = cardBodyFromView(
    view({
      name: 'Narset, Parter of Veils',
      typeLine: 'Legendary Planeswalker — Narset',
      loyalty: '5',
      rulesText:
        "Each opponent can't draw more than one card each turn.\n−2: Look at the top four cards of your library. You may reveal a noncreature, nonland card from among them and put it into your hand. Put the rest on the bottom of your library in a random order.",
    }),
  )
  const html = renderToStaticMarkup(<ComposedCardBody card={narset} />)
  expect(html).toContain('Each opponent can&#x27;t draw more than one card each turn.')
  expect(html.indexOf('draw more than one card')).toBeLessThan(html.indexOf('−2'))
  expect(narset.layout === 'planeswalker' && narset.abilities.map((row) => row.label)).toEqual([
    '',
    '−2',
  ])
  expect(
    parsePlaneswalkerRulesText('[+1]: Untap.\nWhenever you cast a spell, scry 1.\n[−3]: Bounce.'),
  ).toEqual([
    { label: '+1', text: 'Untap.' },
    { label: '', text: 'Whenever you cast a spell, scry 1.' },
    { label: '−3', text: 'Bounce.' },
  ])
  expect(parsePlaneswalkerRulesText('[+2]: Bolt.\n[-X]: Sweep X.')).toEqual([
    { label: '+2', text: 'Bolt.' },
    { label: '−X', text: 'Sweep X.' },
  ])
})

test('parses loyalty and progression rows without card-specific rules', () => {
  expect(parsePlaneswalkerRulesText('[+1]: Draw.\n[-2]: Destroy.')).toEqual([
    { label: '+1', text: 'Draw.' },
    { label: '−2', text: 'Destroy.' },
  ])
  expect(
    parseProgressionRulesText(
      'Level up {W}\nLEVEL 2-6\n3/3\nFirst strike\nLEVEL 7+\n4/4\nDouble strike',
    ),
  ).toEqual({
    introText: 'Level up {W}',
    sections: [
      { label: 'Level 2-6', text: '3/3\nFirst strike' },
      { label: 'Level 7+', text: '4/4\nDouble strike' },
    ],
  })
})

test('a card body keeps the chosen type and colour of its view', () => {
  const card = view({
    name: 'Riptide Replicator',
    typeLine: 'Artifact',
    chosenValues: [
      { kind: 'type', label: 'Bear' },
      { kind: 'color', label: 'Green' },
    ],
  })

  const html = renderToStaticMarkup(<ComposedCardBody card={cardBodyFromView(card)} />)

  expect(html).toContain('aria-label="Chosen type: Bear"')
  expect(html).toContain('aria-label="Chosen color: Green"')
})

test("an emblem's body shows its rules text", () => {
  const card = view({
    name: 'Garruk, Apex Predator',
    typeLine: 'Emblem',
    rulesText: 'You may activate loyalty abilities.',
  })

  const html = renderToStaticMarkup(<ComposedCardBody card={cardBodyFromView(card)} />)

  expect(html).toContain('You may activate loyalty abilities.')
})

function view(values: Partial<CardView> & Pick<CardView, 'name' | 'typeLine'>): CardView {
  return {
    instanceId: 1,
    grpId: 1,
    manaCost: '',
    powerToughness: '',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    imageUrl: '',
    controllerSeatId: 1,
    ...values,
  }
}

test('moves only structured keyword reminders out of displayed card bodies', () => {
  const card = view({
    name: 'Goblin Trailblazer',
    typeLine: 'Creature — Goblin Pirate',
    rulesText:
      "Menace (This creature can't be blocked except by two or more creatures.)\nAn ability (choose up to one target).",
    mechanicHelp: [
      {
        keyword: 'Menace',
        title: 'Menace',
        description: "This creature can't be blocked except by two or more creatures.",
      },
    ],
  })
  expect(cardBodyFromView(card)).toMatchObject({
    rulesText: 'Menace\nAn ability (choose up to one target).',
  })
  expect(cardBodyFromView({ ...card, mechanicHelp: [] })).toMatchObject({
    rulesText: card.rulesText,
  })
  expect(card.rulesText).toContain('(This creature')
  expect(
    cardBodyFromView(
      view({
        name: 'Zurgo Bellstriker',
        typeLine: 'Legendary Creature — Orc Warrior',
        rulesText: 'Dash {1}{R} (You may cast this spell for its dash cost.)',
        mechanicHelp: [
          {
            keyword: 'Dash',
            title: 'Dash',
            description: 'You may cast this spell for its dash cost.',
            cost: '{1}{R}',
          },
        ],
      }),
    ),
  ).toMatchObject({ rulesText: 'Dash {1}{R}' })
})

test('moves numbered keyword actions into help while preserving other parentheses', () => {
  const proliferate =
    'Choose any number of permanents and/or players, then give each another counter of each kind already there.'
  const scry =
    'To scry 2, look at the top two cards of your library, then put any number of them on the bottom and the rest on top in any order.'
  const surveil = 'Look at the top card of your library. You may put that card into your graveyard.'
  const investigate = 'Create a Clue token. It has a draw ability.'
  const flying = {
    keyword: 'Flying',
    title: 'Flying',
    description: 'This creature can only be blocked by creatures with flying or reach.',
  }
  const examples = [
    [
      'Thrummingbird',
      'Flying\nWhenever Thrummingbird deals combat damage to a player, proliferate.',
      proliferate,
      'Proliferate',
    ],
    ['Preordain', 'Scry 2, then draw a card.', scry, 'Scry 2'],
    ['Consider', 'Surveil 1.', surveil, 'Surveil 1'],
    ['Deduce', 'Draw a card. Investigate.', investigate, 'Investigate'],
  ] as const
  for (const [name, ability, description, title] of examples) {
    const unchanged =
      'Choose a creature (choose up to one target).\nSurveil 1. (Make this choice before paying costs.)'
    const card = view({
      name,
      typeLine: name === 'Thrummingbird' ? 'Creature — Phyrexian Bird' : 'Sorcery',
      rulesText: ability + ' (' + description + ')\n' + unchanged,
      mechanicHelp: name === 'Thrummingbird' ? [flying] : [],
    })
    expect(cardBodyFromView(card)).toMatchObject({ rulesText: ability + '\n' + unchanged })
    expect(cardRulesPresentation(card).mechanicHelp.map((row) => row.title)).toEqual(
      name === 'Thrummingbird' ? ['Flying', title] : [title],
    )
    expect(cardRulesPresentation(card).mechanicHelp.at(-1)?.description).toBe(description)
  }
})

test('uses the printed Protection reminder where it differs from Forge help', () => {
  const reminder =
    "This creature can't be blocked, targeted, dealt damage, or enchanted by anything blue."
  const card = view({
    name: 'Goblin Piledriver',
    typeLine: 'Creature — Goblin Warrior',
    rulesText:
      'Protection from blue (' + reminder + ')\nWhenever Goblin Piledriver attacks, it gets +2/+0.',
    mechanicHelp: [
      {
        keyword: 'Protection',
        title: 'Protection from blue',
        description:
          "This creature can't be blocked, targeted, dealt damage, or equipped/enchanted by blue.",
      },
    ],
  })
  expect(cardBodyFromView(card)).toMatchObject({
    rulesText: 'Protection from blue\nWhenever Goblin Piledriver attacks, it gets +2/+0.',
  })
  expect(cardRulesPresentation(card).mechanicHelp).toEqual([
    { keyword: 'Protection', title: 'Protection from blue', description: reminder },
  ])
})

test('moves reminders on Room, Split, Adventure and Omen faces into shared inspection help', () => {
  const reminder = 'This creature can only be blocked by creatures with flying or reach.'
  const linked = {
    grpId: 7,
    name: 'Second face',
    typeLine: 'Creature',
    manaCost: '{2}',
    imageUrl: '',
    powerToughness: '',
    rulesText: 'Flying (' + reminder + ')\nAn ability (choose up to one target).',
    mechanicHelp: [{ keyword: 'Flying', title: 'Flying', description: reminder }],
  }
  for (const layout of ['Room', 'Split', 'Adventure', 'Omen']) {
    const card = view({
      grpId: 1,
      name: 'First face',
      faceLayout: layout,
      typeLine: layout === 'Room' ? 'Enchantment — Room' : 'Creature',
      linkedFaces: [linked],
    })
    const html = renderToStaticMarkup(<ComposedCardBody card={cardBodyFromView(card)} />)
    expect(html).toContain('Flying')
    expect(html).toContain('(choose up to one target)')
    expect(html).not.toContain(reminder)
    expect(cardRulesPresentation(card).faces[0]?.mechanicHelp).toEqual(linked.mechanicHelp)
  }
})

test('recognizes reminder costs and parameters without stripping unrelated parentheses', () => {
  const cases = [
    {
      keyword: 'Cycling',
      cost: '{3}',
      parameter: ' {3}',
      printed: '{3}, Discard this card: Draw a card.',
      description: 'Discard this card: Draw a card.',
    },
    {
      keyword: 'Ninjutsu',
      cost: '{2}{B}',
      parameter: ' {2}{B}',
      printed:
        '{2}{B}: Return an unblocked attacker you control to hand: Put this card onto the battlefield from your hand tapped and attacking.',
      description:
        'Return an unblocked attacker you control to hand: Put this card onto the battlefield from your hand tapped and attacking.',
    },
    {
      keyword: 'Compleated',
      parameter: '',
      printed:
        '{G/W/P} can be paid with {G}, {W}, or 2 life. If life was paid, this planeswalker enters with two fewer loyalty counters.',
      description:
        'This planeswalker enters with two fewer loyalty counters for each Phyrexian mana symbol life was paid for.',
    },
    {
      keyword: 'Prototype',
      cost: '{2}{U}',
      parameter: ' {2}{U} — 3/3',
      printed:
        'You may cast this spell with different mana cost, color, and size. It keeps its abilities and types.',
      description:
        'You may cast this spell with different mana cost, color, and size. It keeps its abilities and types.',
    },
  ]
  for (const { keyword, cost, parameter, printed, description } of cases) {
    const label = keyword + parameter
    const preserved = label + ' (choose up to one target)'
    const card = view({
      name: keyword,
      typeLine: 'Creature',
      rulesText: label + ' (' + printed + ')\n' + preserved,
      mechanicHelp: [{ keyword, title: keyword, cost, description }],
    })
    const projected = cardRulesPresentation(card)
    expect(projected.rulesText).toBe(label + '\n' + preserved)
    expect(projected.mechanicHelp).toEqual([
      { keyword, title: keyword, cost, description: cost ? description : printed },
    ])
  }
})

test('an explicit prohibition dims only the uniquely matched activated ability', () => {
  const card = view({
    name: 'Mind Stone',
    typeLine: 'Artifact',
    rulesText: '{T}: Add {C}.\n{1}, {T}, Sacrifice Mind Stone: Draw a card.',
    activationRestrictions: [
      {
        source: { instanceId: 33, name: 'Pithing Needle' },
        abilityGrpId: 42,
        effect: 'Draw a card.',
      },
    ],
  })
  expect(cardBodyFromView(card).blockedLines).toEqual(new Set([1]))
  expect(cardBodyFromView({ ...card, activationRestrictions: [] }).blockedLines).toBeUndefined()
  expect(
    cardBodyFromView({
      ...card,
      rulesText: card.rulesText + '\n{2}: Draw a card.',
    }).blockedLines,
  ).toEqual(new Set())
})
