import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { buildBoardProjection } from '@engine/state/gre-projection'
import type { CardMeta } from '@engine/state/gre-view-types'
import {
  AnnotationType,
  GameObjectType,
  GameStateType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
} from '@engine/generated/gre'
import { createFixture } from './fixture-builder'
import { ART } from './fixtures'

const heldMetadata = new Map<number, CardMeta>(
  [
    { name: 'Banisher Priest', types: 'Creature', subtypes: 'Human Cleric', manaCost: '{1}{W}{W}' },
    { name: 'Memory Trap', types: 'Enchantment', manaCost: '{2}{W}' },
    { name: 'Llanowar Elves', types: 'Creature', manaCost: '{G}', imageUrl: ART.llanowarElves },
    {
      name: 'Questing Beast',
      types: 'Creature',
      manaCost: '{2}{G}{G}',
      imageUrl: ART.questingBeast,
    },
    { name: 'Wall of Omens', types: 'Creature', manaCost: '{1}{W}', imageUrl: ART.wallOfOmens },
    {
      name: 'Pacifism',
      types: 'Enchantment',
      subtypes: 'Aura',
      manaCost: '{1}{W}',
      imageUrl: ART.pacifism,
    },
    { name: 'Deputy of Detention', types: 'Creature', manaCost: '{1}{W}{U}' },
  ].map((meta, i) => [201 + i, { grpId: 201 + i, imageUrl: null, ...meta }]),
)

type HeldObject = {
  card: string
  seat: 1 | 2
  /** The permanent holding this card in exile. */
  by?: number
  /** The permanent this Aura enchants. */
  on?: number
  pt?: [number, number]
  tapped?: boolean
  faceDown?: boolean
}

function heldBoard(cards: HeldObject[]): BoardSnapshot {
  const objects = cards.map(({ card, seat, by, pt, tapped, faceDown }, i) => ({
    instanceId: 301 + i,
    grpId: [...heldMetadata.values()].find((meta) => meta.name === card)?.grpId ?? 0,
    type: GameObjectType.Card,
    zoneId: by ? 31 : 30,
    controllerSeatId: seat,
    ownerSeatId: seat,
    visibility: Visibility.Public,
    ...(pt && { power: { value: pt[0] }, toughness: { value: pt[1] } }),
    ...(tapped && { isTapped: true }),
    ...(faceDown && { isFacedown: true }),
  }))
  const inZone = (zoneId: number) =>
    objects.filter((object) => object.zoneId === zoneId).map((object) => object.instanceId)
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    turnInfo: { activePlayer: 1, priorityPlayer: 1, turnNumber: 6, phase: 2 },
    players: [
      { systemSeatNumber: 1, lifeTotal: 17 },
      { systemSeatNumber: 2, lifeTotal: 14 },
    ],
    zones: [
      { zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: inZone(30) },
      { zoneId: 31, type: ZoneType.Exile, objectInstanceIds: inZone(31) },
    ],
    gameObjects: objects,
    persistentAnnotations: cards.flatMap(({ by, on }, i): AnnotationInfo[] => [
      ...(by
        ? [
            {
              id: 400 + i,
              type: [AnnotationType.DisplayCardUnderCard],
              affectorId: by,
              affectedIds: [301 + i],
              details: [{ key: 'TemporaryZoneTransfer', valueInt32: [1] }],
            },
          ]
        : []),
      ...(on
        ? [
            {
              id: 500 + i,
              type: [AnnotationType.Attachment],
              affectorId: 301 + i,
              affectedIds: [on],
            },
          ]
        : []),
    ]),
  })
  const projection = buildBoardProjection(state, heldMetadata, false)
  return { ...createFixture(7500).board(), ...projection, gameStateId: 1 }
}

/** Each player has a permanent that exiled one of the other's cards. */
export function heldCardsBoard(): BoardSnapshot {
  return heldBoard([
    { card: 'Banisher Priest', seat: 1, pt: [2, 2] },
    { card: 'Questing Beast', seat: 2, by: 301, pt: [4, 4] },
    { card: 'Memory Trap', seat: 2 },
    { card: 'Wall of Omens', seat: 1, by: 303, pt: [0, 4] },
    { card: 'Banisher Priest', seat: 1, pt: [2, 2] },
    { card: 'Llanowar Elves', seat: 2, pt: [1, 1] },
  ])
}

/** A tapped creature under an Aura holds two known cards and a hidden one. An enchantment holds two. */
export function severalHeldCardsBoard(): BoardSnapshot {
  return heldBoard([
    { card: 'Deputy of Detention', seat: 2, pt: [1, 3], tapped: true },
    { card: 'Llanowar Elves', seat: 2, by: 301, pt: [1, 1] },
    { card: 'Questing Beast', seat: 2, by: 301, pt: [4, 4] },
    { card: '', seat: 2, by: 301, faceDown: true },
    { card: 'Pacifism', seat: 1, on: 301 },
    { card: 'Memory Trap', seat: 1 },
    { card: 'Wall of Omens', seat: 2, by: 306, pt: [0, 4] },
    { card: 'Questing Beast', seat: 2, by: 306, pt: [4, 4] },
    ...Array.from({ length: 6 }, (_, i) => ({
      card: 'Llanowar Elves',
      seat: i % 2 ? (1 as const) : (2 as const),
      pt: [1, 1] as [number, number],
    })),
  ])
}
