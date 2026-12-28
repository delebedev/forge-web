import { expect, test } from 'bun:test'
import type { CardView, LegalAction } from '@engine/state/gre-view-types'
import { ActionType, ZoneType } from '@engine/generated/gre'
import { nonHandActionEntries } from './non-hand-actions'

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
    ['Unknown-action card', 'Graveyard'],
    ['Commander', 'Command zone'],
  ])
  expect(entries[0]?.actions).toEqual([normal, alternate])
  expect(entries[1]?.actions).toEqual([adventure, backAdventure])
  expect(entries[2]?.actions).toEqual([unknownAction])
  expect(entries[3]?.actions).toEqual([commanderAction])
})

test('persistent command cards merge exact actions by instance id and remain inspectable without one', () => {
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
})
test('library actions use the existing rail with exact source and casting identity', () => {
  const top = card(7, 'Grizzly Bears')
  const cast = { ...action(7, ZoneType.Library), label: 'Cast Grizzly Bears from library' }
  const entries = nonHandActionEntries({ nonHandActionCards: [{ card: top, action: cast }] })
  expect(entries).toEqual([
    { card: top, zone: 'Library top', zoneType: ZoneType.Library, actions: [cast] },
  ])
})
test('controlled opponent hand actions use the rail with their source zone', () => {
  const bears = { ...card(8, 'Grizzly Bears'), controllerSeatId: 2 }
  const cast = { ...action(8, ZoneType.Hand), label: 'Cast Grizzly Bears' }
  const entries = nonHandActionEntries({ nonHandActionCards: [{ card: bears, action: cast }] })
  expect(entries).toEqual([
    { card: bears, zone: 'Opponent hand', zoneType: ZoneType.Hand, actions: [cast] },
  ])
})

test('the standing companion gains its action without a second tile', () => {
  const companion = card(101, 'Lurrus')
  const offer = { ...action(101, ZoneType.Sideboard, ActionType.Special), abilityGrpId: 202 }
  expect(nonHandActionEntries({ companion, nonHandActionCards: [] })).toMatchObject([
    { zone: 'Companion', actions: [] },
  ])
  expect(
    nonHandActionEntries({ companion, nonHandActionCards: [{ card: companion, action: offer }] }),
  ).toMatchObject([{ zone: 'Companion', actions: [offer] }])
})
