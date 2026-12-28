import { expect, test } from 'bun:test'
import { GameObjectType } from '@engine/generated/gre'
import { parseTranscriptBundle, transcriptCardMeta } from '@engine/replay/gre-transcript'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import { CardIndex } from '@shared/cards/card-index'
import { indexDraftCard } from '@shared/cards/catalog'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import { cardRulesPresentation } from '@shared/cards/card-rules'
import { cardView } from './gre-card-view'
import { reconcileEffectiveKeywords } from './effective-keywords'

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
    [{ ...help, title: 'Bargain', keyword: 'Bargain' }],
  ]) {
    const replay = cardView(object, [], transcriptCardMeta(bundle({ ...face, mechanicHelp })))!
    expect(cardRulesPresentation(replay, true)).toEqual({ rulesText, faces: [], mechanicHelp: [] })
  }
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

test('only equivalent validated printed and granted help is merged', () => {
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
    cardRulesPresentation({ ...card, mechanicHelp: [{ ...ward, version: 2 }, same] }, true),
  ).toMatchObject({
    rulesText,
    mechanicHelp: [same],
  })
})
