import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardView, LegalAction } from '@engine/state/gre-view-types'
import { ActionType, ZoneType } from '@engine/generated/gre'
import { NonHandActionRail, nonHandActionEntries } from './NonHandActionRail'

function card(instanceId: number, name: string): CardView {
  return {
    instanceId,
    grpId: instanceId,
    name,
    typeLine: 'Instant',
    manaCost: '',
    powerToughness: '',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    imageUrl: '',
    controllerSeatId: 1,
  }
}

function action(
  instanceId: number,
  zoneType: number,
  actionType: ActionType = ActionType.Cast,
  alternativeGrpId = 0,
): LegalAction {
  return {
    actionType,
    instanceId,
    grpId: instanceId,
    facetId: 0,
    abilityGrpId: 0,
    uniqueAbilityId: 0,
    sourceId: 0,
    alternativeGrpId,
    alternativeSourceZcid: 0,
    zoneType,
    hasAlternativeCost: alternativeGrpId > 0,
    label: `${actionType}:${instanceId}:${alternativeGrpId}`,
    cardName: String(instanceId),
    shouldStop: false,
  }
}

test('non-hand rail keeps only exact legal graveyard, exile, and command actions', () => {
  const flashback = card(1, 'Flashback spell')
  const inert = card(2, 'Inert graveyard card')
  const exiled = card(3, 'Exiled card')
  const exiledBack = { ...exiled, grpId: 30, name: 'Exiled back face' }
  const unknown = card(4, 'Unknown-action card')
  const commander = card(5, 'Commander')
  const normal = action(1, ZoneType.Graveyard)
  const alternate = action(1, ZoneType.Graveyard, ActionType.Cast, 88)
  const adventure = action(3, ZoneType.Exile, ActionType.CastAdventure)
  const backAdventure = {
    ...action(3, ZoneType.Exile, ActionType.CastAdventure),
    grpId: 30,
    facetId: 2,
  }
  const unknownAction = action(4, ZoneType.Graveyard, 99 as ActionType)
  const commanderAction = {
    ...action(5, ZoneType.Command),
    label: 'Cast Commander from command zone',
  }

  const entries = nonHandActionEntries({
    nonHandActionCards: [
      { card: flashback, action: normal },
      { card: flashback, action: alternate },
      { card: exiled, action: adventure },
      { card: exiledBack, action: backAdventure },
      { card: unknown, action: unknownAction },
      { card: commander, action: commanderAction },
      { card: inert, action: action(2, ZoneType.Sideboard) },
    ],
  })

  expect(entries.map((entry) => [entry.card.name, entry.zone])).toEqual([
    ['Flashback spell', 'Graveyard'],
    ['Exiled card', 'Exile'],
    ['Exiled back face', 'Exile'],
    ['Unknown-action card', 'Graveyard'],
    ['Commander', 'Command zone'],
  ])
  expect(entries[0]?.actions).toEqual([normal, alternate])
  expect(entries[1]?.actions).toEqual([adventure])
  expect(entries[2]?.actions).toEqual([backAdventure])
  expect(entries[3]?.actions).toEqual([unknownAction])
  expect(entries[4]?.actions).toEqual([commanderAction])
})

test('non-hand cards expose their exact legal ability identity', () => {
  const champion = {
    ...card(1, 'Champion of Dusan'),
    imageUrl: 'https://cards.scryfall.io/normal/front/champion.jpg',
  }
  const renew = { ...action(1, ZoneType.Graveyard, 2, 44), abilityGrpId: 188841 }
  const html = renderToStaticMarkup(
    createElement(NonHandActionRail, {
      entries: [
        { card: champion, zone: 'Graveyard', zoneType: ZoneType.Graveyard, actions: [renew] },
      ],
      disabled: false,
      onAction: () => {},
      onHover: () => {},
    }),
  )

  expect(html).toContain('data-action-types="2"')
  expect(html).toContain('2:ability:188841')
  expect(html).toContain('2:1:188841')
  expect(html).toContain('src="https://cards.scryfall.io/art_crop/front/champion.jpg"')
  expect(html).not.toContain('src="https://cards.scryfall.io/normal/front/champion.jpg"')
})

test('command-zone rail renders its source label and current taxed cost', () => {
  const commander = card(5, 'Commander')
  const cast = {
    ...action(5, ZoneType.Command),
    label: 'Cast Commander from command zone',
    manaCost: '{2}{W}',
  }
  const html = renderToStaticMarkup(
    createElement(NonHandActionRail, {
      entries: [
        { card: commander, zone: 'Command zone', zoneType: ZoneType.Command, actions: [cast] },
      ],
      disabled: false,
      onAction: () => {},
      onHover: () => {},
    }),
  )

  expect(html).toContain('CMD')
  expect(html).toContain('data-source-zone="7"')
  expect(html).toContain('Cast Commander from command zone · Cost {2}{W}')
})

test('persistent command cards merge exact actions by instance id and stay disabled without one', () => {
  const commander = card(5, 'Commander')
  const unavailable = card(6, 'Unavailable commander')
  const cast = { ...action(5, ZoneType.Command), label: 'Cast Commander from command zone' }
  const entries = nonHandActionEntries({
    commandZone: [commander, unavailable],
    nonHandActionCards: [{ card: { ...commander, name: 'Action copy' }, action: cast }],
  })

  expect(
    entries.map((entry) => [
      entry.card.name,
      entry.actions.map((candidate) => candidate.instanceId),
    ]),
  ).toEqual([
    ['Commander', [5]],
    ['Unavailable commander', []],
  ])

  const html = renderToStaticMarkup(
    createElement(NonHandActionRail, {
      entries,
      disabled: false,
      onAction: () => {},
      onHover: () => {},
    }),
  )
  expect(html).toContain('data-card="Unavailable commander"')
  expect(html).toContain('aria-disabled="true"')
  expect(html).toContain('>Not castable</span>')
  expect(html).toContain('Cast Commander from command zone')
})

test('library actions use the existing rail with exact source and casting identity', () => {
  const top = card(7, 'Grizzly Bears')
  const cast = { ...action(7, ZoneType.Library), label: 'Cast Grizzly Bears from library' }
  const entries = nonHandActionEntries({ nonHandActionCards: [{ card: top, action: cast }] })
  expect(entries).toEqual([
    { card: top, zone: 'Library top', zoneType: ZoneType.Library, actions: [cast] },
  ])
  const html = renderToStaticMarkup(
    createElement(NonHandActionRail, {
      entries,
      disabled: false,
      onAction: () => {},
      onHover: () => {},
    }),
  )
  expect(html).toContain('TOP')
  expect(html).toContain('data-source-zone="1"')
  expect(html).toContain('Cast Grizzly Bears from library')
})

test('controlled opponent hand actions use the rail with their source zone', () => {
  const bears = { ...card(8, 'Grizzly Bears'), controllerSeatId: 2 }
  const cast = { ...action(8, ZoneType.Hand), label: 'Cast Grizzly Bears' }
  const entries = nonHandActionEntries({ nonHandActionCards: [{ card: bears, action: cast }] })
  expect(entries).toEqual([
    { card: bears, zone: 'Opponent hand', zoneType: ZoneType.Hand, actions: [cast] },
  ])
  const html = renderToStaticMarkup(
    createElement(NonHandActionRail, {
      entries,
      disabled: false,
      onAction: () => {},
      onHover: () => {},
    }),
  )
  expect(html).toContain('OPP')
  expect(html).toContain(`data-source-zone="${ZoneType.Hand}"`)
  expect(html).toContain('Cast Grizzly Bears')
})

test('command-zone card marks its commander tax and keeps the cast label whole', () => {
  const render = (commanderTax: number | undefined) => {
    const commander = { ...card(5, 'Arabella, Abandoned Doll'), commanderTax }
    const cast = {
      ...action(5, ZoneType.Command),
      label: 'Cast Arabella, Abandoned Doll from command zone',
      manaCost: commanderTax ? `{${commanderTax}}{W}{R}` : '{W}{R}',
    }
    return renderToStaticMarkup(
      createElement(NonHandActionRail, {
        entries: [
          { card: commander, zone: 'Command zone', zoneType: ZoneType.Command, actions: [cast] },
        ],
        disabled: false,
        onAction: () => {},
        onHover: () => {},
      }),
    )
  }

  const untaxed = render(undefined)
  expect(untaxed).not.toContain('Commander tax')
  expect(untaxed).toContain('>Cast {W}{R}</span>')
  for (const tax of [2, 4]) {
    const html = render(tax)
    expect(html).toContain(`title="Commander tax {${tax}}">+${tax}</b>`)
    expect(html).toContain(`>Cast {${tax}}{W}{R}</span>`)
  }
})

test('a costed activation shows its verb and cost even when its label names the ability', () => {
  const unearth = {
    ...action(7, ZoneType.Graveyard),
    actionType: ActionType.Activate,
    label: 'Dregscape Zombie — Unearth',
    manaCost: '{B}',
  }
  const html = renderToStaticMarkup(
    createElement(NonHandActionRail, {
      entries: [
        {
          card: card(7, 'Dregscape Zombie'),
          zone: 'Graveyard',
          zoneType: ZoneType.Graveyard,
          actions: [unearth],
        },
      ],
      disabled: false,
      onAction: () => {},
      onHover: () => {},
    }),
  )
  expect(html).toContain('>Activate {B}</span>')
  expect(html).toContain('title="Dregscape Zombie — Unearth · Cost {B}"')
})
