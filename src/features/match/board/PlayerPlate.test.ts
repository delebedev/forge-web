import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardView } from '@engine/state/gre-view-types'
import { PlayerPlate } from './PlayerPlate'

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

function plate(commanders: CardView[]): string {
  return renderToStaticMarkup(
    createElement(PlayerPlate, {
      player: null,
      seat: 'opponent',
      label: 'Opponent',
      active: false,
      priority: false,
      graveyard: [],
      exile: [],
      commanders,
      onOpenZone: () => {},
    }),
  )
}

test("the opponent plate shows the opponent's commander with its tax", () => {
  const untaxed = plate([commander()])
  expect(untaxed).toContain(
    'aria-label="Opponent&#x27;s commander: Kenrith, the Returned King, no commander tax"',
  )
  expect(untaxed).toContain('data-commander-tax="0"')
  expect(untaxed).not.toContain('>+')
  expect(untaxed).toContain('src="https://cards.scryfall.io/art_crop/front/kenrith.jpg"')

  for (const tax of [2, 4]) {
    const html = plate([commander(tax)])
    expect(html).toContain(`Kenrith, the Returned King, commander tax {${tax}}`)
    expect(html).toContain(`data-commander-tax="${tax}"`)
    expect(html).toContain(`>+${tax}</span>`)
  }
})

test('a plate without commanders shows no commander tile', () => {
  expect(plate([])).not.toContain('commander')
})
