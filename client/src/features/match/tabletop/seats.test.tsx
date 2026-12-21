import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ManaColor } from '@engine/generated/gre'
import type { CardView, FloatingMana } from '@engine/state/gre-view-types'
import { ManaPool } from '@features/match/board/ManaPool'
import { midgameBoard } from '../catalogue/fixtures'
import { project } from './projection'
import { SeatInfo, ZoneList } from './seats'

function seat(mine: boolean, commanders: CardView[] = [], exile: CardView[] = []) {
  const scene = project(
    {
      ...midgameBoard(),
      opponentCommandZone: commanders,
      exile,
      viewer: { ...midgameBoard().viewer, exileCount: exile.length },
    },
    'watch',
    '',
  )
  return {
    scene,
    seat: mine ? ('own' as const) : ('enemy' as const),
    inspect: () => {},
    open: () => {},
    preview: () => {},
    play: () => {},
    hideArt: false,
  }
}

function commander(commanderTax?: number): CardView {
  return {
    instanceId: 113,
    grpId: 901,
    name: 'Kenrith, the Returned King',
    typeLine: 'Legendary Creature',
    manaCost: '{4}{R}',
    powerToughness: '5/5',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    imageUrl: 'https://cards.scryfall.io/normal/front/kenrith.jpg',
    controllerSeatId: 2,
    commanderTax,
  }
}

function plate(commanders: CardView[]) {
  return renderToStaticMarkup(<SeatInfo {...seat(false, commanders)} />)
}
test("the opponent plate shows the opponent's commander with its tax", () => {
  const untaxed = plate([commander()])
  expect(untaxed).toContain(
    'aria-label="Opponent&#x27;s commander: Kenrith, the Returned King, no commander tax"',
  )
  expect(untaxed).not.toContain(' +')
  expect(untaxed).toContain('src="https://cards.scryfall.io/art_crop/front/kenrith.jpg"')

  for (const tax of [2, 4]) {
    const html = plate([commander(tax)])
    expect(html).toContain(`Kenrith, the Returned King, commander tax {${tax}}`)
    expect(html).toContain(` +${tax}<`)
  }
})

test('a plate without commanders shows no commander tile', () => {
  expect(plate([])).not.toContain('commander')
})

function renderPool(manaPool: FloatingMana[]) {
  return renderToStaticMarkup(createElement(ManaPool, { owner: 'Your', pool: manaPool }))
}
test('the player plate shows the colors, amounts and source of floating mana', () => {
  const sourceName = 'Orzhov Signet'
  const markup = renderPool([
    {
      key: 'first',
      color: ManaColor.White,
      count: 1,
      sourceName,
      persistent: false,
      restricted: false,
    },
    {
      key: 'second',
      color: ManaColor.Black,
      count: 2,
      sourceName,
      persistent: false,
      restricted: false,
    },
  ])

  expect(markup).toContain('aria-label="Your floating mana"')
  expect(markup).toContain('aria-label="1 white mana"')
  expect(markup).toContain('aria-label="2 black mana"')
  expect(markup).toContain('aria-description="From Orzhov Signet"')
  expect(markup.match(/ms-cost ms-w/g)).toHaveLength(1)
  expect(markup.match(/ms-cost ms-b/g)).toHaveLength(2)
  expect(markup).not.toContain('data-mana-persistent')
})

test('the player plate labels explicitly kept or restricted mana and compacts large amounts', () => {
  const markup = renderPool([
    { key: 'first', color: ManaColor.Red, count: 12, persistent: true, restricted: true },
  ])

  expect(markup).toContain('aria-label="12 red mana"')
  expect(markup).toContain('Stays as steps and phases end. Spending restrictions apply')
  expect(markup).toContain('>Kept</span>')
  expect(markup).toContain('>Restricted</span>')
  expect(markup).toContain('>×12</span>')
  expect(markup.match(/ms-cost ms-r/g)).toHaveLength(1)
})

test('the player plate hides an empty mana pool', () => {
  expect(renderPool([])).not.toContain('data-mana-pool')
})

function exile(cards: CardView[]) {
  return renderToStaticMarkup(<ZoneList {...seat(true, [], cards)} />)
}
const forest: CardView = {
  instanceId: 1,
  grpId: 10,
  name: 'Forest',
  typeLine: 'Basic Land',
  manaCost: '',
  powerToughness: '',
  imageUrl: '',
  faceDown: false,
  controllerSeatId: 1,
  tapped: false,
  attacking: false,
  playableLand: false,
  playableSpell: false,
  playableActivation: false,
}

test('one permission explains a card without offering a play', () => {
  const html = exile([{ ...forest, exileLinks: [{ kind: 'permission' }] }])
  expect(html).toContain('<b>1</b>')
  expect(html).toContain('Play permission')
  expect(html).not.toContain('data-action-type')
})

test('cards can remain in exile without a permission', () => {
  const html = exile([forest, { ...forest, instanceId: 2 }])
  expect(html).toContain('<b>2</b>')
  expect(html).not.toContain('Play permission')
})
