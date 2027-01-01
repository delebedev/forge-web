import { expect, test } from 'bun:test'
import type { CardView, LegalAction } from '@engine/state/gre-view-types'
import type { PromptView } from '@engine/state/gre-prompt-types'
import { ActionType, GameObjectType } from '@engine/generated/gre'
import {
  actionCardIds,
  attachmentsOf,
  lanesOf,
  manaOffersOf,
  paymentChoices,
  pilesOf,
  promptCandidateIds,
  supportKindsOf,
} from './board-derive'

let nextId = 1

function permanent(name: string, overrides: Partial<CardView> = {}): CardView {
  return {
    instanceId: nextId++,
    grpId: 0,
    name,
    typeLine: 'Basic Land — Forest',
    manaCost: '',
    powerToughness: '',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    controllerSeatId: 1,
    keywords: [],
    ...overrides,
  }
}

test('identical permanents collapse into one pile', () => {
  const piles = pilesOf([permanent('Forest'), permanent('Forest'), permanent('Forest')])

  expect(piles).toHaveLength(1)
  expect(piles[0]?.members).toHaveLength(3)
  expect(piles[0]?.card.name).toBe('Forest')
})

test('tapped and untapped copies pile separately', () => {
  const piles = pilesOf([
    permanent('Forest'),
    permanent('Forest', { tapped: true }),
    permanent('Forest'),
  ])

  expect(piles).toHaveLength(2)
  expect(piles.map((pile) => pile.members.length)).toEqual([2, 1])
  expect(piles[1]?.card.tapped).toBe(true)
})

test('different names never merge', () => {
  const piles = pilesOf([permanent('Forest'), permanent('Mountain'), permanent('Forest')])

  expect(piles).toHaveLength(2)
  expect(piles.map((pile) => pile.card.name)).toEqual(['Forest', 'Mountain'])
})

test('an actionable permanent stays on its own so the action keeps its target', () => {
  const piles = pilesOf([
    permanent('Llanowar Elves', { typeLine: 'Creature — Elf Druid' }),
    permanent('Llanowar Elves', { typeLine: 'Creature — Elf Druid', playableActivation: true }),
    permanent('Llanowar Elves', { typeLine: 'Creature — Elf Druid' }),
  ])

  expect(piles).toHaveLength(2)
  expect(piles[0]?.members).toHaveLength(2)
  expect(piles[1]?.members).toHaveLength(1)
  expect(piles[1]?.card.playableActivation).toBe(true)
})

test('attackers stay individually visible', () => {
  const piles = pilesOf([
    permanent('Goblin', { typeLine: 'Creature — Goblin', attacking: true }),
    permanent('Goblin', { typeLine: 'Creature — Goblin', attacking: true }),
  ])

  expect(piles).toHaveLength(2)
})

test('pile order follows first appearance', () => {
  const piles = pilesOf([permanent('Island'), permanent('Forest'), permanent('Island')])

  expect(piles.map((pile) => pile.card.name)).toEqual(['Island', 'Forest'])
})

test('artifact creatures stay with the creatures', () => {
  const lanes = lanesOf([
    permanent('Bonded Construct', { typeLine: 'Artifact Creature — Construct' }),
  ])

  expect(lanes.creatures.map((c) => c.name)).toEqual(['Bonded Construct'])
  expect(lanes.permanents).toHaveLength(0)
})

test('a permanent that is a creature now sits with the creatures, whatever else it is', () => {
  const lanes = lanesOf([
    permanent('Dryad Arbor', { typeLine: 'Land Creature — Forest Dryad' }),
    permanent("Mishra's Factory", { typeLine: 'Artifact Creature Land — Assembly-Worker' }),
    permanent('Hopeful Initiate', { typeLine: 'Creature — Human Warrior' }),
    permanent('Nyx-Fleece Ram', { typeLine: 'Enchantment Creature — Sheep' }),
    permanent("Smuggler's Copter", { typeLine: 'Artifact Creature — Vehicle' }),
    permanent('Mutavault', { typeLine: 'Land' }),
    permanent('Parked Copter', { typeLine: 'Artifact — Vehicle' }),
  ])
  expect(lanes.creatures.map((card) => card.name)).toEqual([
    'Dryad Arbor',
    "Mishra's Factory",
    'Hopeful Initiate',
    'Nyx-Fleece Ram',
    "Smuggler's Copter",
  ])
  expect(lanes.lands.map((card) => card.name)).toEqual(['Mutavault'])
  expect(lanes.permanents.map((card) => card.name)).toEqual(['Parked Copter'])
})

test('printed basic-land names cannot override current creature types', () => {
  const creature = permanent('Forest', { typeLine: 'Creature', faceDown: true })
  const forest = permanent('Grizzly Bears', { typeLine: 'Land — Forest', faceDown: true })
  const lanes = lanesOf([creature, forest])
  expect(lanes.creatures).toEqual([creature])
  expect(lanes.lands).toEqual([forest])
  expect(lanes.permanents).toEqual([])
})

test('noncreature permanents sort away from lands and creatures', () => {
  const lanes = lanesOf([
    permanent('Forest'),
    permanent('Questing Beast', { typeLine: 'Creature — Beast' }),
    permanent('Treasure', { typeLine: 'Artifact — Treasure' }),
    permanent('Pacifism', { typeLine: 'Enchantment — Aura' }),
  ])

  expect(lanes.lands.map((c) => c.name)).toEqual(['Forest'])
  expect(lanes.creatures.map((c) => c.name)).toEqual(['Questing Beast'])
  expect(lanes.permanents.map((c) => c.name)).toEqual(['Treasure', 'Pacifism'])
})

test('attachments group across controllers and missing hosts remain standalone', () => {
  const host = permanent('Bear', { typeLine: 'Creature' })
  const aura = permanent('Pacifism', {
    typeLine: 'Enchantment — Aura',
    controllerSeatId: 2,
    attachedTo: { kind: 'permanent', instanceId: host.instanceId },
  })
  const missing = permanent('Equipment', { attachedTo: { kind: 'permanent', instanceId: 9999 } })
  const curse = permanent('Curse', { attachedTo: { kind: 'player', seatId: host.instanceId } })
  expect(attachmentsOf([host, aura, missing, curse])).toEqual(new Map([[host.instanceId, [aura]]]))
  expect(attachmentsOf([aura, missing]).size).toBe(0)
})

test('cyclic relationships do not hide permanents or recurse forever', () => {
  const a = permanent('A')
  const b = permanent('B', { attachedTo: { kind: 'permanent', instanceId: a.instanceId } })
  a.attachedTo = { kind: 'permanent', instanceId: b.instanceId }
  expect(attachmentsOf([a, b]).size).toBe(0)
})

test('lands with counters or attachments do not disappear into an identical pile', () => {
  const host = permanent('Forest')
  const countered = permanent('Forest', { counters: [{ type: 1, name: '+1/+1', count: 1 }] })
  expect(
    pilesOf(
      [host, countered, permanent('Forest'), permanent('Forest')],
      new Set([host.instanceId]),
    ).map((pile) => pile.members.length),
  ).toEqual([1, 1, 2])
})

test('phased-out lands do not ghost or hide active identical lands', () => {
  const active = permanent('Forest')
  const ghost = permanent('Forest', { phasedOut: true })
  const piles = pilesOf([active, ghost, permanent('Forest')])
  expect(piles.map((pile) => pile.members.length)).toEqual([2, 1])
  expect(piles[0]?.card.phasedOut).toBeUndefined()
  expect(piles[1]?.card).toBe(ghost)
})

test('a designated bearer never disappears into another land pile', () => {
  const bearer = permanent('Forest', { ringBearer: true })
  const piles = pilesOf([permanent('Forest'), bearer, permanent('Forest')])
  expect(piles.map((pile) => pile.members.length)).toEqual([2, 1])
  expect(piles[1]?.card).toBe(bearer)
})

function soldier(overrides: Partial<CardView> = {}): CardView {
  return permanent('Soldier', {
    typeLine: 'Token Creature — Soldier',
    powerToughness: '1/1',
    ...overrides,
  })
}

test('prepared tokens stand alone, so each spell keeps its creature', () => {
  const sizes = (cards: CardView[]) => pilesOf(cards).map((pile) => pile.members.length)
  expect(sizes([soldier(), soldier()])).toEqual([2])
  expect(sizes([soldier({ prepared: {} }), soldier({ prepared: {} })])).toEqual([1, 1])
})

test('counters, marked damage and changed stats split a token from its pile', () => {
  const plain = [soldier(), soldier()]
  const countered = soldier({
    counters: [{ type: 1, name: '+1/+1', count: 1 }],
    powerToughness: '2/2',
  })
  const damaged = soldier({ damage: 1 })
  const pumped = soldier({ powerToughness: '3/3' })
  const piles = pilesOf([plain[0]!, countered, damaged, pumped, plain[1]!])
  expect(piles.map((pile) => pile.members.length)).toEqual([2, 1, 1, 1])
  // Two tokens carrying the same counter are still identical to each other.
  const twin = soldier({ counters: [{ type: 1, name: '+1/+1', count: 1 }], powerToughness: '2/2' })
  expect(pilesOf([countered, twin]).map((pile) => pile.members.length)).toEqual([2])
})

test('attack candidates stand alone, and stack again once combat is over', () => {
  const tokens = [soldier(), soldier(), soldier()]
  const prompt = {
    kind: 'attackers',
    attackers: tokens.map((token) => ({ attackerInstanceId: token.instanceId, selected: false })),
  } as unknown as PromptView
  expect(pilesOf(tokens, promptCandidateIds(prompt)).map((pile) => pile.members.length)).toEqual([
    1, 1, 1,
  ])
  const inCombat = tokens.map((token, index) => ({
    ...token,
    attacking: index < 2,
    tapped: index < 2,
  }))
  expect(pilesOf(inCombat).map((pile) => pile.members.length)).toEqual([1, 1, 1])
  const afterCombat = inCombat.map((token) => ({ ...token, attacking: false }))
  expect(pilesOf(afterCombat).map((pile) => pile.members.length)).toEqual([2, 1])
})

test('block and target candidates stand alone', () => {
  const tokens = [soldier(), soldier(), soldier(), soldier()]
  const blockers = {
    kind: 'blockers',
    blockers: [{ blockerInstanceId: tokens[0]!.instanceId, attackers: [] }],
  } as unknown as PromptView
  const targets = {
    kind: 'targets',
    candidates: [{ targetInstanceId: tokens[1]!.instanceId }],
  } as unknown as PromptView
  const standAlone = new Set([...promptCandidateIds(blockers), ...promptCandidateIds(targets)])
  expect(pilesOf(tokens, standAlone).map((pile) => pile.members.length)).toEqual([1, 1, 2])
  expect(
    pilesOf([soldier({ blocking: [99] }), soldier()]).map((pile) => pile.members.length),
  ).toEqual([1, 1])
})

test('mana abilities keep a pile together while any other action splits its card out', () => {
  const action = (instanceId: number, actionType: ActionType) =>
    ({ instanceId, actionType }) as unknown as LegalAction
  const treasures = [1, 2, 3].map(() =>
    permanent('Treasure', { typeLine: 'Token Artifact — Treasure' }),
  )
  const mana = treasures.map((card) => action(card.instanceId, ActionType.ActivateMana))
  expect(
    pilesOf(treasures, new Set(actionCardIds(mana))).map((pile) => pile.members.length),
  ).toEqual([3])
  const activate = [...mana, action(treasures[1]!.instanceId, ActionType.Activate)]
  const piles = pilesOf(treasures, new Set(actionCardIds(activate)))
  expect(piles.map((pile) => pile.members.length)).toEqual([2, 1])
  expect(piles[1]?.card).toBe(treasures[1])
})

test('a copy offered no mana ability never shares a pile with one that is', () => {
  const elves = [1, 2, 3].map(() =>
    permanent('Llanowar Elves', { typeLine: 'Creature — Elf Druid', powerToughness: '1/1' }),
  )
  const offers = [elves[1]!, elves[2]!].map(
    (card) =>
      ({
        instanceId: card.instanceId,
        actionType: ActionType.ActivateMana,
        abilityGrpId: 7,
      }) as unknown as LegalAction,
  )
  const piles = pilesOf(elves, new Set(), manaOffersOf(offers))
  expect(piles.map((pile) => pile.members.length)).toEqual([1, 2])
  expect(piles[0]?.card).toBe(elves[0])
  const banners = [1, 2].map(() => permanent('Heraldic Banner', { typeLine: 'Artifact' }))
  const colours = banners.map(
    (card, index) =>
      ({
        instanceId: card.instanceId,
        actionType: ActionType.ActivateMana,
        abilityGrpId: 9,
        label: `Add mana (${index === 0 ? 'Blue' : 'Red'})`,
      }) as unknown as LegalAction,
  )
  expect(pilesOf(banners, new Set(), manaOffersOf(colours))).toHaveLength(2)
})

test('Support permanents group by kind in lane order, keeping arrival order within a kind', () => {
  const view = (name: string, typeLine: string, objectType?: number) =>
    permanent(name, { typeLine, ...(objectType ? { objectType } : {}) })
  const piles = [
    view('Treasure', 'Token Artifact — Treasure', GameObjectType.Token),
    view('Prison', 'Enchantment'),
    view('Stone', 'Artifact'),
    view('Liliana', 'Legendary Planeswalker — Liliana'),
    view('Invasion', 'Battle — Siege'),
    view('Oath', 'Legendary Enchantment'),
  ].map((card) => ({ card, members: [card] }))
  expect(
    supportKindsOf(piles).map((group) => [group.kind, group.piles.map((pile) => pile.card.name)]),
  ).toEqual([
    ['planeswalker', ['Liliana', 'Invasion']],
    ['enchantment', ['Prison', 'Oath']],
    ['artifact', ['Stone']],
    ['token', ['Treasure']],
  ])
})

const tapOffer = (card: CardView) => ({
  interactionKey: 1,
  actionIndex: card.instanceId,
  actionType: 4,
  instanceId: card.instanceId,
  grpId: card.grpId,
  abilityGrpId: card.name.length,
  name: `Tap ${card.name}`,
})
const choiceNames = (tapped: CardView[], others: CardView[] = []) =>
  paymentChoices(
    {
      kind: 'payCosts',
      interactionKey: 1,
      message: 'Pay cost',
      canSubmit: true,
      optional: { cost: '{1}', declineLabel: 'Don’t pay' },
      payCostCandidates: tapped.map(tapOffer),
    },
    [...tapped, ...others],
  ).map(({ name }) => name)

test('a payment lists copies in the same state once, and nothing when that leaves one choice', () => {
  const forests = [
    permanent('Forest'),
    permanent('Forest', { grpId: 9, artwork: { imageUrl: 'other-art' } }),
  ]
  expect(choiceNames(forests)).toEqual([])
  expect(choiceNames([...forests, permanent('Island')])).toEqual(['Tap Forest', 'Tap Island'])
})

test('a payment lists copies that differ, each saying how', () => {
  const enchanted = permanent('Forest')
  const sprawl = permanent('Utopia Sprawl', {
    attachedTo: { kind: 'permanent', instanceId: enchanted.instanceId },
  })
  const animated = permanent('Forest', {
    typeLine: 'Land Creature — Forest Elemental',
    powerToughness: '3/3',
    counters: [{ type: 1, name: '+1/+1', count: 3 }],
  })
  expect(choiceNames([enchanted, permanent('Forest'), animated], [sprawl])).toEqual([
    'Tap Forest (Utopia Sprawl)',
    'Tap Forest',
    'Tap Forest (+1/+1 ×3, 3/3)',
  ])
})

test('casting payments keep the doomed mana source distinct from an untargeted copy', () => {
  const forest = permanent('Forest')
  const doomed = permanent('Forest')
  const choices = paymentChoices(
    {
      kind: 'payCosts',
      interactionKey: 1,
      message: 'Pay costs',
      canSubmit: true,
      payCostCandidates: [forest, doomed].map(tapOffer),
    },
    [forest, doomed],
    [{ id: 'stone-rain', kind: 'targetSpec', from: '1000', to: String(doomed.instanceId) }],
  )
  expect(choices.map(({ name, instanceId }) => [name, instanceId])).toEqual([
    ['Tap Forest', forest.instanceId],
    ['Tap Forest (targeted)', doomed.instanceId],
  ])
})

test('a payment keeps a Ring-bearer and a prepared creature apart from a plain copy', () => {
  const elves = (overrides: Partial<CardView> = {}) =>
    permanent('Llanowar Elves', {
      typeLine: 'Creature — Elf Druid',
      powerToughness: '1/1',
      ...overrides,
    })
  expect(
    choiceNames([
      elves({ ringBearer: true }),
      elves({ prepared: { spell: 'Giant Growth' } }),
      elves(),
    ]),
  ).toEqual([
    'Tap Llanowar Elves (1/1, Ring-bearer)',
    'Tap Llanowar Elves (1/1, Prepared · Giant Growth)',
    'Tap Llanowar Elves (1/1)',
  ])
})
