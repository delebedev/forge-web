import { expect, test } from 'bun:test'
import { GameObjectType } from '@engine/generated/gre'
import { parseTranscriptBundle, transcriptCardMeta } from '@engine/replay/gre-transcript'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import starterDeckFaces from '@engine/testing/starter-deck-faces.json'
import { cardRulesPresentation } from '@shared/cards/card-rules'
import { CardIndex } from '@shared/cards/card-index'
import { indexDraftCard } from '@shared/cards/catalog'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import { cardView } from './gre-card-view'
import type { MechanicHelp } from './gre-view-types'

// Every face with a parenthetical in the nine Commander starter decks, as the engine projects it.
// StarterDeckReadingTest.kt writes the file and checks which reminders have an explanation.
type Face = { name: string; rulesText: string; mechanicHelp?: MechanicHelp[] }
const faces: Face[] = starterDeckFaces
const index = new CardIndex({ catalogVersion: 'test', sets: [], cards: starterDeckFaces })
const object = { grpId: 77, instanceId: 8, type: GameObjectType.Card }
const catalogued = (face: Face) => catalogCardView(indexDraftCard(index.card(face.name)!))
const live = (face: object) =>
  cardView(object, [], parseGreCardMeta({ 77: { ...face, grpId: 77 } }))!
const replayed = (face: object) =>
  cardView(
    object,
    [],
    transcriptCardMeta(
      parseTranscriptBundle({
        cards: { 77: { ...face, grpId: 77 } },
        batches: [{ messages: [] }],
      }),
    ),
  )!
const anchors = (face: Face) =>
  (face.mechanicHelp ?? []).flatMap((item) => (item.reminderAt == null ? [] : [item.reminderAt]))

test('each reminder that leaves a starter deck card is in the panel once, and no other word leaves', () => {
  expect(faces.filter((face) => anchors(face).length > 0).length).toBeGreaterThan(60)
  for (const face of faces) {
    for (const card of [catalogued(face), live(face), replayed(face)]) {
      const shown = cardRulesPresentation(card, true)
      let restored = shown.rulesText
      const explained = shown.mechanicHelp.map((item) => item.description)
      for (const at of anchors(face).sort((a, b) => a - b)) {
        const item = shown.mechanicHelp.find((row) => row.reminderAt === at)
        expect([face.name, item?.description]).toEqual([face.name, expect.any(String)])
        restored = `${restored.slice(0, at)} (${item!.description})${restored.slice(at)}`
        expect(explained.filter((text) => text === item!.description)).toHaveLength(1)
        expect(shown.rulesText).not.toContain(item!.description)
      }
      expect(restored).toBe(face.rulesText)
    }
  }
})

test('without the panel, or in a replay saved before the explanations, every word stays', () => {
  for (const face of faces) {
    expect(cardRulesPresentation(live(face)).rulesText).toBe(face.rulesText)
    expect(cardRulesPresentation(replayed(face)).rulesText).toBe(face.rulesText)
    const { mechanicHelp: _, ...old } = face
    expect(cardRulesPresentation(replayed(old), true)).toEqual({
      rulesText: face.rulesText,
      faces: [],
      mechanicHelp: [],
    })
  }
})

test('an explanation with another cost, number or subject leaves the reminder on the card', () => {
  const face = (name: string) => faces.find((card) => card.name === name)!
  for (const [name, from, to] of [
    ["Raffine's Tower", '{3}, Discard', '{2}, Discard'],
    ['Mask of Memory', '{1}: Attach', '{2}: Attach'],
    ['Four Knocks', 'four time', 'five time'],
    ['Four Knocks', 'This enchantment', 'This creature'],
    ['Tangle Wire', 'four fade', 'three fade'],
    ['Life from the Loam', 'three cards', 'two cards'],
    ['Ornery Tumblewagg', 'power 2', 'power 3'],
    ['Walk the Aeons', 'sacrifice three Islands', 'sacrifice two Islands'],
    ['Sylvia Brightspear', 'Khorvath into', 'Sylvia into'],
    ['Hearthhull, the Worldseed', 'this Spacecraft', 'this Planet'],
    ['Angel of the Ruins', 'a Plains card', 'a Swamp card'],
  ] as const) {
    const card = face(name)
    const rulesText = card.rulesText.replace(from, to)
    expect(rulesText).not.toBe(card.rulesText)
    const changed = {
      ...card,
      rulesText,
      mechanicHelp: card.mechanicHelp?.map((item) => ({
        ...item,
        description: item.description.replace(from, to),
      })),
    }
    // The changed reminder is still where its explanation points, so only its wording can keep it.
    const reworded = changed.mechanicHelp!.find((item) => item.description.includes(to))!
    expect(rulesText.startsWith(` (${reworded.description})`, reworded.reminderAt)).toBe(true)
    expect(cardRulesPresentation(live(changed), true).rulesText).toBe(rulesText)
  }
})

test('a mechanic the card prints and also gains is explained once', () => {
  for (const [name, keyword, description] of [
    [
      'Archangel of Thune',
      'Lifelink',
      'Damage dealt by this creature also causes its controller to gain that much life.',
    ],
    [
      'Winnowing',
      'Convoke',
      "Your creatures can help cast this spell. Each creature you tap while playing this spell reduces its cost by {1} or by one mana of that creature's color.",
    ],
  ] as const) {
    const card = live(faces.find((face) => face.name === name)!)
    const granted = { keyword, title: keyword, description, granted: true }
    const printed = cardRulesPresentation(card, true)
    const gained = { ...card, mechanicHelp: [...(card.mechanicHelp ?? []), granted] }
    expect(cardRulesPresentation(gained, true)).toEqual(printed)
  }
})
