import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardView } from '@engine/state/gre-view-types'
import { CardPreview } from './CardPreview'
import { HIDDEN_FACE_LABEL, HIDDEN_FACE_NOTE, OWN_HIDDEN_FACE_NOTE } from './inspection'

test('face-down inspection exposes neither identity nor mechanic help', () => {
  const card: CardView = {
    instanceId: 1,
    grpId: 2,
    name: 'Secret creature',
    typeLine: 'Creature — Ninja',
    manaCost: '{2}{U}',
    powerToughness: '3/2',
    rulesText: 'Ninjutsu {1}{U}\nFlying',
    artwork: {
      imageUrl: 'https://cards.scryfall.io/normal/front/secret.jpg',
      artist: 'Secret painter',
    },
    faceDown: true,
    controllerSeatId: 2,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    mechanicHelp: [
      {
        keyword: 'Flying',
        title: 'Flying',
        description: "This creature can't be blocked except by creatures with flying or reach.",
        version: 1,
      },
    ],
  }

  const html = renderToStaticMarkup(<CardPreview card={card} />)

  expect(html).toContain('aria-label="Face-down card inspection"')
  expect(html).not.toContain('Secret creature')
  expect(html).not.toContain('Secret painter')
  expect(html).not.toContain('secret.jpg')
  expect(html).not.toContain('Ninjutsu')
  expect(html).not.toContain('Secret help.')
})

test('an owned face-down card is inspected by its printed face, marked as hidden', () => {
  const printed: CardView = {
    instanceId: 1,
    grpId: 2,
    name: 'Secret creature',
    typeLine: 'Creature — Ninja',
    manaCost: '{2}{U}',
    powerToughness: '3/2',
    rulesText: 'Ninjutsu {1}{U}\nFlying',
    faceDown: false,
    controllerSeatId: 1,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    mechanicHelp: [
      {
        keyword: 'Flying',
        title: 'Flying',
        description: "This creature can't be blocked except by creatures with flying or reach.",
        version: 1,
      },
    ],
  }
  const card: CardView = {
    ...printed,
    typeLine: 'Creature',
    manaCost: '',
    powerToughness: '2/2',
    faceDown: true,
    hiddenFace: printed,
    hiddenFaceSoleViewer: true,
  }

  const html = renderToStaticMarkup(<CardPreview card={card} />)

  expect(html).toContain('aria-label="Secret creature (face down) inspection"')
  expect(html).toContain('Creature — Ninja')
  expect(html).toContain('3/2')
  expect(html).toContain('creatures with flying or reach.')
  expect(html).toContain(HIDDEN_FACE_LABEL)
  expect(html).toContain(OWN_HIDDEN_FACE_NOTE)

  const offered = renderToStaticMarkup(
    <CardPreview card={card} offers={['Turn Secret creature face up {2}{U}']} />,
  )
  expect(offered).toContain('Turn Secret creature face up ')
  expect(offered).toContain('aria-label="U"')
  expect(html).not.toContain('face up')

  const shared = renderToStaticMarkup(
    <CardPreview card={{ ...card, hiddenFaceSoleViewer: false }} />,
  )
  expect(shared).toContain(HIDDEN_FACE_NOTE)
  expect(shared).not.toContain('Only you')
  const replay = renderToStaticMarkup(<CardPreview card={card} replay />)
  expect(replay).toContain(HIDDEN_FACE_NOTE)
  expect(replay).not.toContain('Only you')
})

test('dungeon inspection shows its full image', () => {
  const card: CardView = {
    instanceId: 401,
    grpId: 78769,
    name: 'Lost Mine of Phandelver',
    typeLine: 'Dungeon',
    manaCost: '',
    powerToughness: '',
    artwork: { imageUrl: 'https://cards.scryfall.io/normal/front/dungeon.jpg' },
    controllerSeatId: 1,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
  }
  const html = renderToStaticMarkup(<CardPreview card={card} />)

  expect(html).toContain('src="https://cards.scryfall.io/normal/front/dungeon.jpg"')
  expect(html).toContain('alt="Lost Mine of Phandelver"')
  expect(renderToStaticMarkup(<CardPreview card={card} hideCardArt />)).not.toContain(
    'src="https://cards.scryfall.io/normal/front/dungeon.jpg"',
  )
})

test('the preview names the damage marked on a creature, and nothing without it', () => {
  const tusker: CardView = {
    instanceId: 1,
    grpId: 2,
    name: 'Kalonian Tusker',
    typeLine: 'Creature — Beast',
    manaCost: '{G}{G}',
    powerToughness: '3/3',
    controllerSeatId: 2,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
  }

  expect(renderToStaticMarkup(<CardPreview card={tusker} />)).not.toContain('damage marked')
  expect(renderToStaticMarkup(<CardPreview card={{ ...tusker, damage: 2 }} />)).toContain(
    '<span>2 damage marked</span>',
  )
})

test('inspection explains a turn allowance separately from an already used ability', () => {
  const card: CardView = {
    instanceId: 1,
    grpId: 2,
    name: 'Walker',
    typeLine: 'Planeswalker',
    manaCost: '',
    powerToughness: '',
    controllerSeatId: 1,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    loyaltyActivationsRemaining: 2,
    limitedAbilities: [{ text: 'Add two mana.', usesRemaining: 0 }],
    grantedRules: [{ text: 'Whenever this creature attacks, draw a card.', from: 'Gisa' }],
  }
  const html = renderToStaticMarkup(<CardPreview card={card} />)
  expect(html).toContain('2 activations left this turn.')
  expect(html).toContain('Already used')
  expect(html).toContain('Add two mana.')
  expect(html).toContain('From Gisa')
  expect(html).toContain('Whenever this creature attacks, draw a card.')
  const unnamed = renderToStaticMarkup(
    <CardPreview card={{ ...card, grantedRules: [{ text: 'Draw a card.' }] }} />,
  )
  expect(unnamed).toContain('Gained ability')
  expect(unnamed).toContain('Draw a card.')
  expect(unnamed).not.toContain('From ')
  const hidden = renderToStaticMarkup(<CardPreview card={{ ...card, faceDown: true }} />)
  expect(hidden).not.toContain('Add two mana.')
  expect(hidden).not.toContain('Gisa')
  expect(hidden).not.toContain('activations left')
})

test('attributes help to the reverse face only when inspection shows its rules', () => {
  const face = {
    grpId: 7,
    name: 'Imperial Moth',
    typeLine: 'Creature — Insect',
    manaCost: '',
    powerToughness: '2/4',
    rulesText: 'Flying',
    mechanicHelp: [
      {
        keyword: 'Flying',
        title: 'Flying',
        description: "This creature can't be blocked except by creatures with flying or reach.",
        version: 1,
      },
    ],
  }
  const card: CardView = {
    instanceId: 1,
    grpId: 2,
    name: 'Front face',
    typeLine: 'Creature',
    manaCost: '',
    powerToughness: '',
    controllerSeatId: 1,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    faceLayout: 'Transform',
    linkedFaces: [face],
  }
  const inspection = renderToStaticMarkup(<CardPreview card={card} />)
  expect(inspection).toContain('Imperial Moth</small>')
  expect(inspection).toContain('creatures with flying or reach.')
  const saga = renderToStaticMarkup(
    <CardPreview
      card={{ ...card, typeLine: 'Enchantment — Saga', rulesText: 'I — Draw a card.' }}
    />,
  )
  expect(saga).not.toContain('creatures with flying or reach.')
  const walker = renderToStaticMarkup(
    <CardPreview card={{ ...card, typeLine: 'Legendary Planeswalker' }} />,
  )
  expect(walker).not.toContain('creatures with flying or reach.')
  const specialize = renderToStaticMarkup(
    <CardPreview
      card={{
        ...card,
        faceLayout: 'Specialize',
        linkedFaces: [face, { ...face, name: 'Third face' }],
      }}
    />,
  )
  expect(specialize).not.toContain('creatures with flying or reach.')
})

test('Adventure and Omen keep the main-face reminder in its passive panel', () => {
  const description = "This creature can't be blocked except by two or more creatures."
  const other = {
    grpId: 3,
    name: 'Other',
    typeLine: 'Sorcery',
    manaCost: '',
    powerToughness: '',
    rulesText: 'Draw a card.',
  }
  for (const faceLayout of ['Adventure', 'Omen']) {
    const card: CardView = {
      instanceId: 1,
      grpId: 2,
      name: 'Main face',
      typeLine: 'Creature',
      manaCost: '',
      powerToughness: '',
      tapped: false,
      attacking: false,
      playableLand: false,
      playableSpell: false,
      playableActivation: false,
      controllerSeatId: 1,
      faceLayout,
      rulesText: `Menace (${description})`,
      linkedFaces: [other],
      mechanicHelp: [
        { keyword: 'Menace', title: 'Menace', version: 1, reminderAt: 6, description },
      ],
    }
    const html = renderToStaticMarkup(<CardPreview card={card} />)
    expect(html.split('creatures.</p>')).toHaveLength(2)
    expect(html).toContain('Main face</small>')
    expect(html).toContain('Draw a card.')
  }
})
