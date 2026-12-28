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
    rulesText: 'Ninjutsu {1}{U}',
    imageUrl: 'https://cards.scryfall.io/normal/front/secret.jpg',
    faceDown: true,
    controllerSeatId: 2,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    mechanicHelp: [
      { keyword: 'Ninjutsu', title: 'Ninjutsu', description: 'Secret help.', version: 1 },
    ],
  }

  const html = renderToStaticMarkup(<CardPreview card={card} />)

  expect(html).toContain('aria-label="Face-down card inspection"')
  expect(html).not.toContain('Secret creature')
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
    rulesText: 'Ninjutsu {1}{U}',
    imageUrl: '',
    faceDown: false,
    controllerSeatId: 1,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    mechanicHelp: [
      { keyword: 'Ninjutsu', title: 'Ninjutsu', description: 'Secret help.', version: 1 },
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
  expect(html).toContain('Secret help.')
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
    imageUrl: 'https://cards.scryfall.io/normal/front/dungeon.jpg',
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
    imageUrl: '',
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
    imageUrl: '',
    controllerSeatId: 1,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    loyaltyActivationsRemaining: 2,
    limitedAbilities: [{ text: 'Add two mana.', usesRemaining: 0 }],
  }
  const html = renderToStaticMarkup(<CardPreview card={card} />)
  expect(html).toContain('2 activations left this turn.')
  expect(html).toContain('Already used')
  expect(html).toContain('Add two mana.')
  const hidden = renderToStaticMarkup(<CardPreview card={{ ...card, faceDown: true }} />)
  expect(hidden).not.toContain('Add two mana.')
  expect(hidden).not.toContain('activations left')
})

test('attributes help to the reverse face only when inspection shows its rules', () => {
  const face = {
    grpId: 7,
    name: 'Imperial Moth',
    typeLine: 'Creature — Insect',
    manaCost: '',
    imageUrl: '',
    powerToughness: '2/4',
    rulesText: 'Flying',
    mechanicHelp: [{ keyword: 'Flying', title: 'Flying', description: 'Evasion.', version: 1 }],
  }
  const card: CardView = {
    instanceId: 1,
    grpId: 2,
    name: 'Front face',
    typeLine: 'Creature',
    manaCost: '',
    powerToughness: '',
    imageUrl: '',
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
  expect(inspection).toContain('Evasion.')
  const saga = renderToStaticMarkup(
    <CardPreview
      card={{ ...card, typeLine: 'Enchantment — Saga', rulesText: 'I — Draw a card.' }}
    />,
  )
  expect(saga).not.toContain('Evasion.')
  const walker = renderToStaticMarkup(
    <CardPreview card={{ ...card, typeLine: 'Legendary Planeswalker' }} />,
  )
  expect(walker).not.toContain('Evasion.')
  const specialize = renderToStaticMarkup(
    <CardPreview
      card={{
        ...card,
        faceLayout: 'Specialize',
        linkedFaces: [face, { ...face, name: 'Third face' }],
      }}
    />,
  )
  expect(specialize).not.toContain('Evasion.')
})
