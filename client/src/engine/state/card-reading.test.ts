import { expect, test } from 'bun:test'
import { AnnotationType, GameObjectType } from '@engine/generated/gre'
import { parseTranscriptBundle, transcriptCardMeta } from '@engine/replay/gre-transcript'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import { CardIndex } from '@shared/cards/card-index'
import { indexDraftCard } from '@shared/cards/catalog'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import { cardRulesPresentation } from '@shared/cards/card-rules'
import { cardView } from './gre-card-view'
import { reconcileEffectiveKeywords } from './effective-keywords'
import type { MechanicHelp } from './gre-view-types'
import { permanentState } from './permanent-state'

const name = 'Parting Gust'
const declaration = 'Gift a tapped Fish'
const explanation =
  'You may promise an opponent a gift as you cast this spell. If you do, they create a tapped 1/1 blue Fish creature token before its other effects.'
const instruction =
  "Exile target nontoken creature. If the gift wasn't promised, return that creature to the battlefield under its owner's control with a +1/+1 counter on it at the beginning of the next end step."
const rulesText = `${declaration} (${explanation})\n${instruction}`
const help = {
  keyword: 'Gift',
  title: declaration,
  description: explanation,
  version: 1,
  reminderAt: declaration.length,
  cost: null,
}
const face = { grpId: 77, name, types: 'Instant', rulesText, mechanicHelp: [help] }
const object = { grpId: 77, instanceId: 8, type: GameObjectType.Card }
const bundle = (meta: unknown) =>
  parseTranscriptBundle({ cards: { 77: meta }, batches: [{ messages: [] }] })

test('the illustration keeps its credit in a game and a saved replay', () => {
  const illustrated = { ...face, imageUrl: 'gust.jpg', artist: 'Painter' }
  for (const meta of [
    parseGreCardMeta({ 77: illustrated }),
    transcriptCardMeta(bundle(illustrated)),
  ]) {
    expect(cardView(object, [], meta)).toMatchObject({
      artwork: { imageUrl: 'gust.jpg', artist: 'Painter' },
    })
  }
})

test('a validated face reads the same from the card index, live metadata and a saved replay', () => {
  const index = new CardIndex({ catalogVersion: 'test', sets: [], cards: [face] })
  const catalog = catalogCardView(indexDraftCard(index.card(name)!))
  const live = cardView(object, [], parseGreCardMeta({ 77: face }))!
  const replay = cardView(object, [], transcriptCardMeta(bundle(face)))!
  const expected = { rulesText: `${declaration}\n${instruction}`, faces: [], mechanicHelp: [help] }
  for (const card of [catalog, live, replay]) {
    expect(cardRulesPresentation(card, true)).toEqual(expected)
    expect(cardRulesPresentation(card).rulesText).toBe(rulesText)
  }
})

test('bad or legacy replay help cannot remove the historical text or add a panel row', () => {
  for (const mechanicHelp of [
    null,
    { ...help },
    [{ ...help, version: undefined, description: 'When it enters, they %s.' }],
    [{ ...help, description: 'Malformed %s.' }],
    [{ ...help, reminderAt: help.reminderAt + 1 }],
    [{ ...help, version: 2 }],
  ]) {
    const replay = cardView(object, [], transcriptCardMeta(bundle({ ...face, mechanicHelp })))!
    expect(cardRulesPresentation(replay, true)).toEqual({ rulesText, faces: [], mechanicHelp: [] })
  }
})

test('each matching reminder leaves the card, and one the card words differently stays', () => {
  const infect =
    'This creature deals damage to creatures in the form of -1/-1 counters and to players in the form of poison counters.'
  const cycling = '{2}, Discard this card: Draw a card.'
  const row = { version: 1, cost: null }
  const flying = {
    ...row,
    keyword: 'Flying',
    title: 'Flying',
    description: "This creature can't be blocked except by creatures with flying or reach.",
  }
  const printed = `Flying\nInfect (${infect})\nCycling {2} (${cycling})`
  const drake = {
    ...face,
    types: 'Creature',
    rulesText: printed,
    mechanicHelp: [
      flying,
      { ...row, keyword: 'Infect', title: 'Infect', description: infect, reminderAt: 13 },
      {
        ...row,
        keyword: 'Cycling',
        title: 'Cycling',
        cost: '{2}',
        description: cycling,
        reminderAt: printed.indexOf(` (${cycling})`),
      },
    ],
  }
  const read = (meta: object, gained: MechanicHelp[] = []) => {
    const card = cardView(object, [], transcriptCardMeta(bundle(meta)))!
    const { rulesText, mechanicHelp } = cardRulesPresentation(
      { ...card, mechanicHelp: [...(card.mechanicHelp ?? []), ...gained] },
      true,
    )
    return [rulesText, mechanicHelp.map((item) => item.title)]
  }
  const all = ['Flying\nInfect\nCycling {2}', ['Flying', 'Infect', 'Cycling']]
  expect(read(drake)).toEqual(all)
  // Gaining what the card already prints explains nothing new.
  expect(read(drake, [{ ...flying, description: 'Flying help.', granted: true }])).toEqual(all)
  expect(read({ ...drake, rulesText: printed.replace('Draw a card', 'Draw two cards') })).toEqual([
    'Flying\nInfect\nCycling {2} ({2}, Discard this card: Draw two cards.)',
    ['Flying', 'Infect'],
  ])
  // Games saved before the explanations carry none.
  expect(read({ ...drake, mechanicHelp: undefined })).toEqual([printed, []])
})

test('explicit loss, grants and copies do not move the original reminder', () => {
  const card = cardView(object, [], parseGreCardMeta({ 77: face }))!
  const granted = { keyword: 'Flying', title: 'Flying', description: 'Flying help.', granted: true }
  const changed = { ...card, mechanicHelp: [help, granted] }
  expect(cardRulesPresentation({ ...changed, abilityLoss: null }, true)).toMatchObject({
    rulesText,
    mechanicHelp: [granted],
  })
  expect(
    cardRulesPresentation(reconcileEffectiveKeywords(changed, new Set(['gift'])), true),
  ).toMatchObject({
    rulesText,
    mechanicHelp: [granted],
  })
  expect(cardRulesPresentation({ ...changed, copy: true }, true)).toMatchObject({
    rulesText,
    mechanicHelp: [granted],
  })
  expect(cardRulesPresentation(changed, true).mechanicHelp).toEqual([help, granted])
})

test('a grant merges with the printed keyword at the same cost only', () => {
  const ward = {
    keyword: 'Ward',
    title: 'Ward',
    cost: '{2}',
    description:
      'Whenever this permanent becomes the target of a spell or ability an opponent controls, counter it unless that player pays {2}.',
    version: 1,
    reminderAt: 'Ward {2}'.length,
  }
  const rulesText = `Ward {2} (${ward.description})`
  const card = cardView(
    object,
    [],
    parseGreCardMeta({ 77: { ...face, types: 'Creature', rulesText } }),
  )!
  const { reminderAt: _, ...printed } = ward
  const same = { ...printed, granted: true }
  const distinct = { ...same, cost: '{3}', description: same.description.replace('{2}', '{3}') }
  expect(
    cardRulesPresentation({ ...card, mechanicHelp: [ward, same, distinct] }, true),
  ).toMatchObject({
    rulesText: 'Ward {2}',
    mechanicHelp: [ward, distinct],
  })
  expect(
    cardRulesPresentation({ ...card, mechanicHelp: [{ ...ward, reminderAt: 1 }, same] }, true),
  ).toMatchObject({
    rulesText,
    mechanicHelp: [same],
  })
})

test('live Ward grants share a passive explanation at the same cost without changing ability rows', () => {
  const wardText = (subject: string, cost: string) =>
    `Whenever this ${subject} becomes the target of a spell or ability an opponent controls, counter it unless that player pays ${cost}.`
  const ward = {
    keyword: 'Ward',
    title: 'Ward',
    cost: '{2}',
    version: 1,
    reminderAt: 15,
    description: wardText('creature', '{2}'),
  }
  const meta = parseGreCardMeta({
    77: {
      grpId: 77,
      name: 'Archive Dragon',
      types: 'Creature — Dragon',
      rulesText: `Flying\nWard {2} (${ward.description})\nWhen Archive Dragon enters, scry 2.`,
      mechanicHelp: [ward],
    },
    90: {
      grpId: 90,
      name: 'Rith, Liberated Primeval',
      abilities: {
        91: { keyword: 'Ward {2}', manaCost: '{2}', text: wardText('permanent', '{2}') },
      },
    },
    92: {
      grpId: 92,
      name: 'Another source',
      abilities: {
        93: { keyword: 'Ward {3}', manaCost: '{3}', text: wardText('permanent', '{3}') },
      },
    },
  })
  const live = {
    ...object,
    uniqueAbilities: [
      { id: 1, grpId: 91 },
      { id: 2, grpId: 93 },
    ],
  }
  const view = cardView(live, [], meta)!
  const grant = {
    type: [AnnotationType.AddAbility],
    affectedIds: [object.instanceId],
    details: [{ key: 'grpid', valueInt32: [91, 93] }],
  }
  const show = (abilities: typeof live.uniqueAbilities) =>
    permanentState(
      [grant],
      meta,
      new Map([[object.instanceId, { ...live, uniqueAbilities: abilities }]]),
    )(view)
  const decorated = show(live.uniqueAbilities)
  expect(decorated.grantedKeywords).toEqual(['Ward {2}', 'Ward {3}'])
  expect(decorated.mechanicHelp).toHaveLength(3)
  expect(cardRulesPresentation(decorated, true)).toEqual({
    rulesText: 'Flying\nWard {2}\nWhen Archive Dragon enters, scry 2.',
    faces: [],
    mechanicHelp: [
      ward,
      {
        keyword: 'Ward {3}',
        title: 'Ward',
        cost: '{3}',
        granted: true,
        description: wardText('permanent', '{3}'),
      },
    ],
  })
  expect(cardRulesPresentation(show([]), true).mechanicHelp).toEqual([ward])
})

test('Warp and artifact gifts move only their exact reminders into inspection help', () => {
  for (const [types, declaration, description] of [
    [
      'Creature — Angel',
      'Warp {1}{W}',
      'You may cast this card from your hand for its warp cost. Exile this creature at the beginning of the next end step, then you may cast it from exile on a later turn.',
    ],
    [
      'Enchantment',
      'Warp {1}{W}',
      'You may cast this card from your hand for its warp cost. Exile this enchantment at the beginning of the next end step, then you may cast it from exile on a later turn.',
    ],
    [
      'Instant',
      'Gift a Treasure',
      `You may promise an opponent a gift as you cast this spell. If you do, they create a Treasure token before its other effects. It's an artifact with "{T}, Sacrifice this token: Add one mana of any color."`,
    ],
    [
      'Instant',
      'Gift a Food',
      `You may promise an opponent a gift as you cast this spell. If you do, they create a Food token before its other effects. It's an artifact with "{2}, {T}, Sacrifice this token: You gain 3 life."`,
    ],
  ] as const) {
    const warp = declaration.startsWith('Warp')
    const row = {
      ...help,
      keyword: warp ? 'Warp' : 'Gift',
      title: warp ? 'Warp' : declaration,
      cost: warp ? '{1}{W}' : null,
      description,
      reminderAt: declaration.length,
    }
    const rulesText = `${declaration} (${description})\n${instruction}`
    const meta = { ...face, types, rulesText, mechanicHelp: [row] }
    const card = cardView(object, [], parseGreCardMeta({ 77: meta }))!
    expect(cardRulesPresentation(card, true)).toEqual({
      rulesText: `${declaration}\n${instruction}`,
      faces: [],
      mechanicHelp: [row],
    })
    expect(cardRulesPresentation(card).rulesText).toBe(rulesText)
  }
})

test('an emblem credits the source illustration', () => {
  const source = { ...face, imageUrl: 'source.jpg', artist: 'Painter' }
  const emblem = { instanceId: 10, type: GameObjectType.Emblem, objectSourceGrpId: 77 }
  expect(cardView(emblem, [], parseGreCardMeta({ 77: source }))).toMatchObject({
    artwork: { imageUrl: 'source.jpg', artist: 'Painter' },
  })
})

test('a replay replacing a legacy image drops the old printing credit', () => {
  const old = {
    ...face,
    imageUrl: 'https://api.scryfall.com/cards/named?format=image',
    artist: 'Old artist',
  }
  const meta = transcriptCardMeta(bundle(old))
  expect(meta.get(77)?.artist).toBeUndefined()
  expect(cardView(object, [], meta)?.artwork?.imageUrl).toContain('/api/public/cards/image?')
})
