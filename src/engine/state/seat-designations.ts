import {
  annotationDetailInt,
  annotationHasType,
  asArray,
  asNumber,
  isRecord,
  type ProtoObject,
} from './gre-records'
import type { CardView } from './gre-view-types'

const ANNOTATION_ABILITY_WORD_ACTIVE = 39
const ANNOTATION_DESIGNATION = 45
/** Seat ids are 1 and 2; larger ids are object instances, as in `commanderObjectInstanceIds`. */
const MAX_SEAT_ID = 2

function isSeatId(id: number): boolean {
  return id > 0 && id <= MAX_SEAT_ID
}

/** A lasting seat designation earned through a seat-owned ability-word count. */
export type SeatDesignation = {
  designationType: number
  name: string
  /** The short label that fits a plate tile. */
  tileLabel: string
  abilityWord: string
  /** Set once the seat has the designation; it lasts for the rest of the game. */
  gained: boolean
  /** The seat's current count while a permanent with the ability word is on the battlefield. */
  progress: { value: number; threshold: number } | null
  /** The inspection view for the gained designation. */
  card: CardView
}

type SeatDesignationKind = Pick<
  SeatDesignation,
  'designationType' | 'name' | 'tileLabel' | 'abilityWord'
> & {
  description: string
}

/** Designations a seat earns from its own ability-word count (CR 702.131, CR 702.195). */
const SEAT_DESIGNATION_KINDS: readonly SeatDesignationKind[] = [
  {
    designationType: 6,
    name: "City's blessing",
    tileLabel: 'Blessing',
    abilityWord: 'Ascend',
    description:
      "You have the city's blessing for the rest of the game. Cards with ascend check for it.",
  },
  {
    designationType: 25,
    name: 'Enduring story',
    tileLabel: 'Story',
    abilityWord: 'Storied',
    description:
      'You have an enduring story for the rest of the game. Cards with storied check for it.',
  },
]

/** Reads seat-owned designation rows and the ability-word count rows that lead to them. */
export function seatDesignations(
  annotations: Iterable<ProtoObject>,
): Map<number, SeatDesignation[]> {
  const gained = new Map<number, Set<number>>()
  const progress = new Map<number, Map<number, SeatDesignation['progress']>>()
  for (const annotation of annotations) {
    if (annotationHasType(annotation, ANNOTATION_DESIGNATION, 'Designation')) {
      const kind = kindForType(annotationDetailInt(annotation, 'DesignationType'))
      if (!kind) {
        continue
      }
      for (const seat of asArray(annotation['affectedIds']).map(asNumber)) {
        if (isSeatId(seat)) {
          gained.set(seat, (gained.get(seat) ?? new Set()).add(kind.designationType))
        }
      }
    } else if (annotationHasType(annotation, ANNOTATION_ABILITY_WORD_ACTIVE, 'AbilityWordActive')) {
      const name = asArray(detailRow(annotation, 'AbilityWordName')?.['valueString'])[0]
      const kind = SEAT_DESIGNATION_KINDS.find((candidate) => candidate.abilityWord === name)
      const seat = asNumber(annotation['affectorId'])
      if (!kind || !isSeatId(seat)) {
        continue
      }
      const rows = progress.get(seat) ?? new Map()
      rows.set(kind.designationType, {
        value: annotationDetailInt(annotation, 'value'),
        threshold: annotationDetailInt(annotation, 'threshold'),
      })
      progress.set(seat, rows)
    }
  }
  const result = new Map<number, SeatDesignation[]>()
  for (const seat of new Set([...gained.keys(), ...progress.keys()])) {
    result.set(
      seat,
      SEAT_DESIGNATION_KINDS.flatMap((kind) => {
        const has = gained.get(seat)?.has(kind.designationType) === true
        const count = progress.get(seat)?.get(kind.designationType) ?? null
        if (!has && !count) {
          return []
        }
        return [
          {
            designationType: kind.designationType,
            name: kind.name,
            tileLabel: kind.tileLabel,
            abilityWord: kind.abilityWord,
            gained: has,
            progress: count,
            card: designationCard(kind, seat),
          },
        ]
      }),
    )
  }
  return result
}

function kindForType(designationType: number): SeatDesignationKind | undefined {
  return SEAT_DESIGNATION_KINDS.find((kind) => kind.designationType === designationType)
}

function detailRow(annotation: ProtoObject, key: string): ProtoObject | undefined {
  return asArray(annotation['details'])
    .filter(isRecord)
    .find((row) => row['key'] === key)
}

function designationCard(kind: SeatDesignationKind, seatId: number): CardView {
  return {
    instanceId: 0,
    grpId: 0,
    name: kind.name,
    typeLine: 'Designation',
    manaCost: '',
    powerToughness: '',
    imageUrl: '',
    rulesText: kind.description,
    controllerSeatId: seatId,
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
  }
}
