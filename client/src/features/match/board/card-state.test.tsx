import { createFixture } from '../catalogue/fixture-builder'
import { counterIcon } from '@shared/cards/mana'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { LegalAction } from '@engine/state/gre-view-types'
import { localStore } from '@shared/browser-storage'
import { boardView } from './board-view'
import { Card, cardIsPlayable } from '@shared/cards/Card'

function action(overrides: Partial<LegalAction>): LegalAction {
  return {
    actionType: 2,
    instanceId: 101,
    grpId: 123,
    facetId: 0,
    abilityGrpId: 456,
    uniqueAbilityId: 0,
    sourceId: 0,
    alternativeGrpId: 0,
    alternativeSourceZcid: 0,
    zoneType: 2,
    hasAlternativeCost: false,
    label: 'Memory Cycle — Cycling {2}',
    cardName: 'Memory Cycle',
    shouldStop: true,
    ...overrides,
  }
}

test('battlefield Room shows both current door states', () => {
  const card = {
    instanceId: 101,
    grpId: 900,
    name: 'Surgical Suite // Hospital Room',
    typeLine: 'Enchantment — Room',
    manaCost: '',
    powerToughness: '',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    imageUrl: '',
    controllerSeatId: 1,
    roomDoors: [
      { grpId: 901, name: 'Surgical Suite', manaCost: '{1}{W}', unlocked: true },
      { grpId: 902, name: 'Hospital Room', manaCost: '{3}{W}', unlocked: false },
    ],
  }
  const html = renderToStaticMarkup(<Card card={card} variant="board" />)

  expect(html).toContain('aria-label="Surgical Suite: unlocked"')
  expect(html).toContain('aria-label="Hospital Room: locked"')
})

test('visible gameplay card images load eagerly', () => {
  const { card } = createFixture()
  const visible = card('Llanowar Elves', { art: 'https://cards.example/normal/llanowar.jpg' })
  const html = [
    renderToStaticMarkup(<Card card={visible} variant="board" />),
    renderToStaticMarkup(<Card card={visible} variant="hand" />),
  ].join('')

  expect(html).toContain('src="https://cards.example/art_crop/llanowar.jpg"')
  expect(html).not.toContain('src="https://cards.example/normal/llanowar.jpg"')
  expect(html).not.toContain('loading="lazy"')
})

test('card action tuples keep normal and distinct alternate casts correlated', () => {
  const card = {
    instanceId: 101,
    grpId: 123,
    name: 'Branching Card',
    typeLine: 'Creature',
    manaCost: '',
    powerToughness: '2/2',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    imageUrl: '',
    controllerSeatId: 1,
  }

  expect(cardIsPlayable(card, [16])).toBe(true)
  expect(cardIsPlayable(card, [])).toBe(false)
  expect(cardIsPlayable({ ...card, playableSpell: true })).toBe(true)

  const html = renderToStaticMarkup(
    <Card
      card={card}
      actions={[
        action({ actionType: 1, abilityGrpId: 0 }),
        action({
          actionType: 1,
          abilityGrpId: 179264,
          alternativeGrpId: 170,
          alternativeKeyword: 'jump_start',
          hasAlternativeCost: true,
        }),
        action({
          actionType: 1,
          abilityGrpId: 179265,
          alternativeGrpId: 199,
          alternativeKeyword: 'escape',
          hasAlternativeCost: true,
        }),
        action({ actionType: 2, abilityGrpId: 789 }),
      ]}
    />,
  )
  expect(html).toContain('data-action-types="1 1 1 2"')
  expect(html).toContain('1:0')
  expect(html).toContain('1:1:179264')
  expect(html).toContain('1:1:179265')
  expect(html).toContain('1:keyword:jump_start:179264')
  expect(html).toContain('1:keyword:escape:179265')
  expect(html).not.toContain('1:keyword:escape:179264')
  expect(html).toContain('1:ability:179264')
  expect(html).not.toContain('1:0:179264')
  expect(html).not.toContain('2:1:789')
})

test('counter icon mapping only uses installed Mana glyphs', async () => {
  const css = await Bun.file('node_modules/mana-font/css/mana.css').text()
  for (const name of [
    '+1/+1',
    '-1/-1',
    'Stun',
    'Shield',
    'Charge',
    'Loyalty',
    'Lore',
    'Time',
    'Finality',
  ]) {
    const classes = counterIcon(name)
    expect(classes).not.toBeNull()
    expect(css).toContain(`.${classes!.split(' ')[1]}::before`)
  }
  expect(counterIcon('Counter 9999')).toBeNull()
})

test('card art preference publishes once and remains independent of game state', () => {
  const initial = boardView.snapshot().hideCardArt
  let publishes = 0
  const unsubscribe = boardView.subscribe(() => {
    publishes += 1
  })
  boardView.setHideCardArt(!initial)
  expect(boardView.snapshot().hideCardArt).toBe(!initial)
  expect(publishes).toBe(1)
  boardView.setHideCardArt(!initial)
  expect(publishes).toBe(1)
  unsubscribe()
  boardView.setHideCardArt(initial)
})

test('a board starts on Celestial and keeps a saved Classic', () => {
  const key = 'forge-web.board-view.playmat'
  const saved = localStore.getItem(key)
  try {
    localStore.removeItem(key)
    boardView.reload()
    expect(boardView.snapshot().playmat).toBe('Celestial')
    localStore.setItem(key, 'Classic')
    boardView.reload()
    expect(boardView.snapshot().playmat).toBe('Classic')
  } finally {
    if (saved === null) {
      localStore.removeItem(key)
    } else {
      localStore.setItem(key, saved)
    }
    boardView.reload()
  }
})

test('the saved playmat survives card art changes and a settings reload', () => {
  const initial = boardView.snapshot()
  try {
    boardView.setPlaymat('Ginkgo')
    boardView.setHideCardArt(!initial.hideCardArt)
    boardView.reload()
    expect(boardView.snapshot()).toEqual({ playmat: 'Ginkgo', hideCardArt: !initial.hideCardArt })
    boardView.setPlaymat('Classic')
    expect(boardView.snapshot().hideCardArt).toBe(!initial.hideCardArt)
  } finally {
    boardView.setHideCardArt(initial.hideCardArt)
    boardView.setPlaymat(initial.playmat)
  }
})
