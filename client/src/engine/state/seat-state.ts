import { annotationDetail, annotationDetailInt, annotationHasType } from './gre-records'
import type { GreTables } from './gre-tables'
import {
  Visibility,
  ZoneType,
  AnnotationType,
  type AnnotationInfo,
  type PlayerInfo,
} from '../generated/gre'
import type { CommanderDamage } from './commander-damage'
import {
  DESIGNATION_TYPE_COMMANDER,
  DESIGNATION_TYPE_COMPANION,
  DESIGNATION_TYPE_MONARCH,
  playerSeatIds,
} from './gre-constants'
import { counterTotals, forgeCounterTotals } from './counter-state'
import type { CardMeta } from './gre-view-types'

/** A commander that deals this much combat damage to a player makes them lose (CR 704.6c). */
export const COMMANDER_DAMAGE_LIMIT = 21

/**
 * One piece of a player's own state, shown on that player's plate: a seat designation, a
 * seat-owned ability-word count, a counter on the player, or a commander's combat damage to them.
 */
export type SeatMarker = {
  /** Unique per seat: the row family and its identity. */
  key: string
  kind: 'designation' | 'count' | 'counter' | 'commanderDamage'
  /** The full name, for the accessible label and the inspection view. */
  name: string
  /** The short text that fits a plate chip. */
  label: string
  /** A mana-font class, 'crown' for the one mark that font lacks, or null for a letter mark. */
  icon: string | null
  /** The number; null for a state without one, or a total that is not known. */
  value: number | null
  /** A number the plate cannot know, such as commander damage dealt before a restored game. */
  unknown?: boolean
  /** The count at which the state is reached, when the row carries one. */
  threshold: number | null
  /** A one-word label for an upright phone, where the full one does not fit. */
  shortLabel?: string
  /** Art for a marker that names a card, such as a commander or a companion. */
  imageUrl?: string
  /** What it is, in a sentence or two, for the chip's explanation. */
  description: string
}

/** How the plate shows a kind of row; a kind the core starts sending needs only an entry here. */
type MarkerStyle = { name: string; label: string; icon: string | null; description: string }

/**
 * Seat designations by `DesignationType`. Commander (1) is left out: its card is the commander
 * tile and command zone. A type with no entry is not shown, so the plate never guesses a name.
 */
const DESIGNATIONS: ReadonlyMap<number, MarkerStyle & { countWord?: string }> = new Map([
  [
    DESIGNATION_TYPE_MONARCH,
    {
      name: 'Monarch',
      label: 'Monarch',
      icon: 'crown',
      description:
        'The monarch draws a card at the beginning of their end step. When a creature deals combat damage to them, its controller becomes the monarch.',
    },
  ],
  [
    6,
    {
      name: "City's blessing",
      label: 'Blessing',
      icon: 'ms ms-ability-ascend',
      countWord: 'Ascend',
      description:
        "You have the city's blessing for the rest of the game. Cards with ascend check for it.",
    },
  ],
  [
    DESIGNATION_TYPE_COMPANION,
    {
      name: 'Companion',
      label: 'Companion',
      icon: 'ms ms-ability-companion',
      description:
        'This player revealed a companion. Once per game they may pay {3} to put it into their hand.',
    },
  ],
  [
    21,
    {
      name: 'Speed',
      label: 'Speed',
      icon: null,
      description:
        "Speed rises by 1, up to 4, the first time in each of this player's turns that an opponent loses life. Max speed abilities work at 4.",
    },
  ],
  [
    25,
    {
      name: 'Enduring story',
      label: 'Story',
      icon: null,
      countWord: 'Storied',
      description:
        'You have an enduring story for the rest of the game. Cards with storied check for it.',
    },
  ],
])

/** Seat-owned ability-word counts with a known icon; any other name shows with a letter mark. */
const COUNT_ICONS: ReadonlyMap<string, string> = new Map([
  ['Ascend', 'ms ms-ability-ascend'],
  ['Delirium', 'ms ms-ability-delirium'],
])

/** Counters on a player by the counter's name; any other kind shows with a letter mark. */
const COUNTERS: ReadonlyMap<string, Pick<MarkerStyle, 'icon' | 'description'>> = new Map([
  [
    'Poison',
    {
      icon: 'ms ms-ability-toxic',
      description: 'A player with ten or more poison counters loses.',
    },
  ],
  ['Energy', { icon: 'ms ms-energy', description: 'Energy pays for costs that show {E}.' }],
])

function commanderKey(seat: number) {
  return `commanderDamage:${seat}:`
}

export function commanderDamageFrom(marker: SeatMarker, seat: number) {
  return marker.kind === 'commanderDamage' && marker.key.startsWith(commanderKey(seat))
}

/**
 * Every marker each seat has, from the rows that carry a player's own state: seat `Designation`
 * rows, `AbilityWordActive` rows a seat owns that carry a `value`, `Counter` rows on a seat, and
 * the commander damage folded from earlier frames. Ordered commander damage, designations,
 * counts, counters.
 */
export function seatMarkers(
  annotations: Iterable<AnnotationInfo>,
  cardMeta: Map<number, CardMeta>,
  commanderDamage: readonly CommanderDamage[] | null = [],
  registeredSeats: readonly number[] = [],
  players?: ReadonlyMap<number, PlayerInfo>,
): Map<number, SeatMarker[]> {
  const seats = playerSeatIds(registeredSeats)
  const isSeatId = (id: number) => seats.has(id)
  const rows = [...annotations]
  const markers = new Map<number, SeatMarker[]>()
  const add = (seat: number, marker: SeatMarker) =>
    markers.set(seat, [...(markers.get(seat) ?? []), marker])

  for (const hit of commanderDamage ?? unknownCommanderDamage(rows, [...seats])) {
    const meta = cardMeta.get(hit.grpId)
    const commander = meta?.name ?? 'A commander'
    const known = hit.damage != null
    add(hit.recipientSeatId, {
      key: commanderKey(hit.commanderSeatId) + hit.grpId,
      kind: 'commanderDamage',
      name: `Commander damage from ${commander}`,
      // With art hidden the name stands in for it: before any epithet, and one word on a phone.
      label: meta?.name ? meta.name.split(',')[0]! : 'Commander',
      shortLabel: meta?.name ? shortName(meta.name) : 'Commander',
      icon: null,
      value: hit.damage,
      unknown: !known,
      threshold: COMMANDER_DAMAGE_LIMIT,
      imageUrl: meta?.imageUrl ?? undefined,
      description: `${
        known
          ? `${commander} has dealt ${hit.damage} combat damage to this player.`
          : `The combat damage ${commander} dealt this player before the game was restored is not known.`
      } ${COMMANDER_DAMAGE_LIMIT} combat damage from one commander loses the game.`,
    })
  }

  const gained = new Map<number, Set<string>>()
  for (const row of rows) {
    if (!annotationHasType(row, AnnotationType.Designation)) {
      continue
    }
    const designationType = annotationDetailInt(row, 'DesignationType')
    const style = DESIGNATIONS.get(designationType)
    for (const seat of (row.affectedIds ?? []).filter(isSeatId)) {
      if (!style) {
        continue
      }
      if (style.countWord) {
        gained.set(seat, (gained.get(seat) ?? new Set()).add(style.countWord))
      }
      const value = annotationDetail(row, 'value') ? annotationDetailInt(row, 'value') : null
      const meta = cardMeta.get(annotationDetailInt(row, 'grpid'))
      add(seat, {
        key: `designation:${designationType}`,
        kind: 'designation',
        name: meta?.name ? `${style.name}: ${meta.name}` : style.name,
        label: style.label,
        icon: style.icon,
        value,
        threshold: null,
        imageUrl: meta?.imageUrl ?? undefined,
        description: style.description,
      })
    }
  }

  for (const row of rows) {
    const seat = row.affectorId ?? 0
    const word = annotationDetail(row, 'AbilityWordName')?.valueString?.[0]
    if (
      !annotationHasType(row, AnnotationType.AbilityWordActive) ||
      !isSeatId(seat) ||
      !word ||
      !annotationDetail(row, 'value') ||
      gained.get(seat)?.has(word)
    ) {
      continue
    }
    const threshold = annotationDetail(row, 'threshold')
      ? annotationDetailInt(row, 'threshold')
      : null
    const name = wordLabel(word)
    const goal = [...DESIGNATIONS.values()].find((style) => style.countWord === word)
    add(seat, {
      key: `count:${word}`,
      kind: 'count',
      name,
      label: name,
      icon: COUNT_ICONS.get(word) ?? null,
      value: annotationDetailInt(row, 'value'),
      threshold,
      description:
        goal && threshold != null
          ? `At ${threshold}, this player gets the ${goal.name.toLowerCase()} for the rest of the game.`
          : `This player's ${name.toLowerCase()} count.`,
    })
  }

  const annotated = counterTotals(rows)
  for (const seat of seats) {
    const counters = [
      ...(annotated.get(seat) ?? []),
      ...forgeCounterTotals(players?.get(seat)?.forgeCounters),
    ]
    for (const counter of counters) {
      const style = COUNTERS.get(counter.name)
      add(seat, {
        key: `counter:${counter.type}`,
        kind: 'counter',
        name: counter.name,
        label: counter.name,
        icon: style?.icon ?? null,
        value: counter.count,
        threshold: null,
        description: style?.description ?? `${counter.name} counters on this player.`,
      })
    }
  }
  return markers
}

/** `NumberOfCreaturesYouControl` reads as "Number of creatures you control". */
function wordLabel(word: string): string {
  const spaced = word.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** Each seat's commanders from its seat-scoped designation rows. */
export function designatedCommanders(rows: readonly AnnotationInfo[], seats: readonly number[]) {
  const isSeatId = (id: number) => seats.includes(id)
  const commanders = new Map<string, { commanderSeatId: number; grpId: number }>()
  for (const row of rows) {
    const grpId = annotationDetailInt(row, 'grpid')
    if (
      !annotationHasType(row, AnnotationType.Designation) ||
      annotationDetailInt(row, 'DesignationType') !== DESIGNATION_TYPE_COMMANDER ||
      grpId <= 0
    ) {
      continue
    }
    for (const seat of (row.affectedIds ?? []).filter(isSeatId)) {
      commanders.set(`${seat}:${grpId}`, { commanderSeatId: seat, grpId })
    }
  }
  return [...commanders.values()]
}

/** On a late join, damage from each commander to each other player is unknown. */
function unknownCommanderDamage(rows: readonly AnnotationInfo[], seats: readonly number[]) {
  return designatedCommanders(rows, seats).flatMap((commander) =>
    seats
      .filter((seat) => seat !== commander.commanderSeatId)
      .map((recipientSeatId) => ({
        ...commander,
        recipientSeatId,
        damage: null,
      })),
  )
}

/** A card's first word that is not an article: 'Tymna the Weaver' reads Tymna. */
function shortName(name: string): string {
  const words = name.split(',')[0]!.split(' ')
  return words.find((word) => !['A', 'An', 'The'].includes(word)) ?? words[0]!
}

/** At the deal the engine exposes the chosen companion publicly in its owner's private sideboard. */
export function publicCompanion(
  tables: GreTables,
  seat: number,
  designations?: readonly AnnotationInfo[],
) {
  for (const zone of tables.zones.values()) {
    if (zone.type !== ZoneType.Sideboard || zone.ownerSeatId !== seat) {
      continue
    }
    for (const id of zone.objectInstanceIds) {
      const card = tables.objects.get(id)
      if (card?.visibility === Visibility.Public && card.grpId) {
        // Only the opening reveal may use a public card without a designation.
        if (
          !designations ||
          designations.some(
            (row) =>
              annotationHasType(row, AnnotationType.Designation) &&
              row.affectedIds?.includes(id) &&
              annotationDetailInt(row, 'DesignationType') === DESIGNATION_TYPE_COMPANION,
          )
        ) {
          return card
        }
      }
    }
  }
  return undefined
}
