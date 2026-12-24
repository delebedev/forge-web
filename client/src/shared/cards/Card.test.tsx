import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardView } from '@engine/state/gre-view-types'
import { Card } from './Card'

const concealed: CardView = {
  instanceId: 1,
  grpId: 10,
  name: 'Hidden printed face',
  typeLine: 'Creature',
  manaCost: '{4}{U}',
  powerToughness: '2/2',
  imageUrl: '',
  faceDown: true,
  controllerSeatId: 1,
  tapped: false,
  attacking: false,
  playableLand: false,
  playableSpell: false,
  playableActivation: false,
}

test('a concealed creature displays public stats without its printed identity', () => {
  const html = renderToStaticMarkup(<Card card={concealed} variant="board" />)
  expect(html).toContain('data-pt="2/2"')
  expect(html).toContain('Face-down card')
  expect(html).not.toContain('Hidden printed face')
  expect(html).not.toContain('{4}{U}')
})

test('a face-down land displays no creature stats', () => {
  const html = renderToStaticMarkup(
    <Card card={{ ...concealed, typeLine: 'Land — Forest', powerToughness: '' }} variant="board" />,
  )
  expect(html).not.toContain('data-pt=')
  expect(html).toContain('Face-down card')
})

test('marked damage reads as the toughness left, and an undamaged creature reads as printed', () => {
  const creature = { ...concealed, name: 'Kalonian Tusker', faceDown: false, powerToughness: '3/3' }
  const undamaged = renderToStaticMarkup(<Card card={creature} variant="board" />)
  expect(undamaged).toContain('data-pt="3/3">3/3</span>')
  expect(undamaged).not.toContain('damage')
  expect(renderToStaticMarkup(<Card card={{ ...creature, damage: 0 }} variant="board" />)).toBe(
    undamaged,
  )

  const damaged = renderToStaticMarkup(<Card card={{ ...creature, damage: 2 }} variant="board" />)
  expect(damaged).toContain('data-damage="2"')
  expect(damaged).toContain('aria-label="3/3, 2 damage marked"')
  expect(damaged).toMatch(/>3\/<span[^>]*>1<\/span><\/span>/)

  const overkill = renderToStaticMarkup(
    <Card card={{ ...creature, powerToughness: '0/1', damage: 2 }} variant="board" />,
  )
  expect(overkill).toContain('aria-label="0/1, 2 damage marked"')
  expect(overkill).toMatch(/>0\/<span[^>]*>-1<\/span><\/span>/)
})

test('a Class shows its reached level on the board alongside counters', () => {
  const card = {
    ...concealed,
    faceDown: false,
    name: 'Druid Class',
    typeLine: 'Enchantment — Class',
    powerToughness: '',
    counters: [{ type: 2, count: 1, name: 'Shield' }],
  }
  const render = (classLevel?: number) =>
    renderToStaticMarkup(<Card card={{ ...card, classLevel }} variant="board" />)
  expect(render()).not.toContain('data-class-level')
  expect(render(2)).toContain('data-class-level="2">Level 2')
  expect(render(3)).toContain('data-class-level="3">Level 3')
  expect(render(3)).not.toContain('Level 2')
  expect(render(3)).toContain('data-counter-count="1"')
})

test('a loyalty allowance does not imply that the planeswalker is currently playable', () => {
  const card = {
    ...concealed,
    faceDown: false,
    typeLine: 'Planeswalker',
    loyaltyActivationsRemaining: 1,
  }
  const html = renderToStaticMarkup(<Card card={card} variant="opponent" />)
  expect(html).toContain('1 use left')
  expect(html).toContain('aria-description="1 loyalty activation left this turn"')
  expect(renderToStaticMarkup(<Card card={{ ...card, faceDown: true }} />)).not.toContain(
    'use left',
  )
  expect(renderToStaticMarkup(<Card card={{ ...card, phasedOut: true }} />)).not.toContain(
    'use left',
  )
})

test('a mana-source mark is part of the tile description', () => {
  const land = { ...concealed, faceDown: false, typeLine: 'Land' }
  const html = renderToStaticMarkup(<Card card={land} variant="board" manaHint />)
  expect(html).toContain('aria-description="Tap for mana"')
  expect(renderToStaticMarkup(<Card card={land} variant="board" />)).not.toContain('Tap for mana')
  const walker = { ...land, typeLine: 'Planeswalker', loyaltyActivationsRemaining: 1 }
  expect(renderToStaticMarkup(<Card card={walker} variant="board" manaHint />)).toContain(
    'aria-description="Tap for mana. 1 loyalty activation left this turn"',
  )
})

test('a permanent with two card types names both when its art is hidden', () => {
  const arbor = {
    ...concealed,
    faceDown: false,
    name: 'Dryad Arbor',
    typeLine: 'Land Creature — Forest Dryad',
  }
  expect(renderToStaticMarkup(<Card card={arbor} variant="board" />)).toContain('LAND CREATURE')
})

test('an attacker names the permanent it attacks, and the permanent counts its attackers', () => {
  const attacker = { ...concealed, faceDown: false, attacking: true }
  const html = renderToStaticMarkup(
    <Card card={{ ...attacker, attackTargetName: 'Liliana of the Veil' }} variant="board" />,
  )
  expect(html).toContain('aria-description="Attacks Liliana of the Veil"')
  // As a block target the tile is a button, whose children are not announced.
  expect(
    renderToStaticMarkup(
      <Card
        card={{ ...attacker, attackTargetName: 'Liliana of the Veil' }}
        variant="board"
        onClick={() => {}}
      />,
    ),
  ).toMatch(/<button[^>]*aria-description="Attacks Liliana of the Veil"/)
  expect(renderToStaticMarkup(<Card card={attacker} variant="board" />)).not.toContain('Attacks')
  const walker = { ...concealed, faceDown: false, typeLine: 'Planeswalker', attackedBy: 2 }
  expect(renderToStaticMarkup(<Card card={walker} variant="board" />)).toContain(
    'aria-description="Attacked by 2 creatures"',
  )
})
