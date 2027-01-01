import { playerLabel } from './gre-constants'
import { ZoneType } from '../generated/gre'
import { projectGameEvents, type CardReference, type GameEvent } from './game-events'
import type { GameState } from './gre-accumulator'
import type { CardMeta } from './gre-view-types'

export { actionVerb } from './game-events'

export const GAME_LOG_LIMIT = 100

export type GameLogEntry = {
  id: number
  turn: number
  text: string
  stateId?: number
  grpId?: number
  ownAction?: 'Cast' | 'Play' | 'Activate'
}
type LogPart = string | CardReference
type StoredEntry = {
  id: number
  stateId: number
  turn: number
  parts: LogPart[]
  ownAction?: GameLogEntry['ownAction']
}

const TRANSFER_TEXT: Readonly<Record<string, string>> = {
  Resolve: ' resolves.',
  Destroy: ' is destroyed.',
  Sacrifice: ' is sacrificed.',
  Countered: ' is countered.',
  Discard: ' is discarded.',
  Mill: ' is milled.',
  Exile: ' is exiled.',
  Foretell: ' is foretold.',
  Warp: ' is exiled.',
  SBA_Damage: ' dies after damage.',
  SBA_Deathtouch: ' dies after damage.',
  SBA_ZeroToughness: ' dies with toughness 0 or less.',
  SBA_LegendRule: ' goes to the graveyard under the legend rule.',
  SBA_UnattachedAura: ' goes to the graveyard.',
}

function transferParts(
  event: Extract<GameEvent, { kind: 'transfer' }>,
  viewer: number,
  seats: number,
): LogPart[] {
  const { card, category, from, to } = event
  if (from?.type === ZoneType.Graveyard && to?.type === ZoneType.Hand && to.ownerSeatId > 0) {
    const self = to.ownerSeatId === viewer
    return [
      self ? 'You put ' : playerLabel(to.ownerSeatId, viewer, seats) + ' puts ',
      card ?? 'a card',
      self ? ' into your hand.' : ' into their hand.',
    ]
  }
  if (event.publicPutIntoLibrary) {
    return [card ?? 'A card', ' returns to the library.']
  }
  let suffix = TRANSFER_TEXT[category]
  if (category === 'Bounce' || category === 'Return') {
    switch (to?.type) {
      case ZoneType.Hand:
        suffix = ' returns to hand.'
        break
      case ZoneType.Library:
        suffix = ' returns to the library.'
        break
      default:
        suffix = ' returns.'
    }
  }
  return suffix ? [card ?? 'A card', suffix] : []
}

const ACTION_TEXT: Record<'Cast' | 'Play' | 'Activate', [string, string]> = {
  Cast: [' cast ', ' casts '],
  Play: [' play ', ' plays '],
  Activate: [' activate an ability of ', ' activates an ability of '],
}

function listParts(values: readonly (LogPart | null)[]): LogPart[] {
  return values.flatMap((value, index) => [
    ...(index === 0 ? [] : [index === values.length - 1 ? ' and ' : ', ']),
    value ?? 'a card',
  ])
}

function logParts(event: GameEvent, viewer: number, seats: number): LogPart[][] {
  switch (event.kind) {
    case 'scheme':
      return [
        [
          playerLabel(event.seatId, viewer, seats),
          event.seatId === viewer ? ' set ' : ' sets ',
          event.card,
          ' in motion.',
        ],
      ]
    case 'action':
      return [
        [
          playerLabel(event.seatId, viewer, seats),
          ACTION_TEXT[event.verb][event.seatId === viewer ? 0 : 1],
          event.card ?? 'a card',
          '.',
        ],
      ]
    case 'damage':
      return event.recipients.map((recipient) => {
        const target =
          'seatId' in recipient
            ? playerLabel(recipient.seatId, viewer, seats).toLowerCase()
            : (recipient.card ?? 'a card')
        return event.source
          ? [event.source, ` deals ${event.amount} damage to `, target, '.']
          : [`${event.amount} damage to `, target, '.']
      })
    case 'transfer': {
      const parts = transferParts(event, viewer, seats)
      return parts.length ? [parts] : []
    }
    case 'life': {
      const { seatId, before, after, source } = event
      const subject = playerLabel(seatId, viewer, seats)
      const verb = after > before ? 'gain' : 'lose'
      const change = `${subject} ${verb}${seatId === viewer ? '' : 's'} ${Math.abs(after - before)} life`
      const totals = ` (${before} → ${after}).`
      return [source ? [change, ' from ', source, totals] : [change, totals]]
    }
    case 'chance': {
      const { chance, source } = event
      const self = chance.seatId === viewer
      const who = playerLabel(chance.seatId, viewer, seats)
      const cause: LogPart[] = source ? [' for ', source] : []
      if ('won' in chance) {
        const verb = chance.won ? 'win' : 'lose'
        return [[`${who} ${verb}${self ? '' : 's'} a coin flip`, ...cause, '.']]
      }
      const { sides, natural, result, ignored } = chance
      const modified = result === natural ? '' : `, changed to ${result}`
      return [
        [
          `${who} roll${self ? '' : 's'} a d${sides}`,
          ...cause,
          `: ${natural}${ignored ? ', ignored' : modified}.`,
        ],
      ]
    }
    case 'monarch':
      return [
        [
          playerLabel(event.seatId, viewer, seats),
          event.seatId === viewer ? ' become the monarch.' : ' becomes the monarch.',
        ],
      ]
    case 'look':
      return [['You see ', event.card, '.']]
    case 'reveal': {
      const cards = listParts(event.cards)
      return [
        event.source
          ? [event.source, ' reveals ', ...cards, '.']
          : [...cards, event.cards.length === 1 ? ' is revealed.' : ' are revealed.'],
      ]
    }
    case 'choice': {
      const self = event.seatId === viewer
      const chosen = event.chosen.length ? listParts(event.chosen) : ['nothing']
      const random = event.random ? [' at random'] : []
      const source: LogPart[] = event.source ? [' for ', event.source] : []
      return [
        [
          self ? 'You choose ' : playerLabel(event.seatId, viewer, seats) + ' chooses ',
          ...chosen,
          ...random,
          ...source,
          '.',
        ],
      ]
    }
  }
}

/** Match-local history folded at the same authoritative boundary as the board. */
export class GameLog {
  private entries: StoredEntry[] = []
  // A scheme can outlive the rolling log. Preserve its boundary for replay and rollback.
  private schemes: { stateId: number; grpId: number }[] = []
  private latestStateId = 0
  private nextId = 0

  reset(): void {
    this.entries = []
    this.schemes = []
    this.latestStateId = 0
    this.nextId = 0
  }

  append(previous: GameState, state: GameState, full: boolean): void {
    // A recovered boundary may roll back later decisions. Discard their events.
    const opening = full && this.latestStateId === 0
    if (full && !opening) {
      this.schemes = this.schemes.filter((item) => item.stateId <= state.gameStateId)
      this.entries = this.entries.filter((entry) => entry.stateId <= state.gameStateId)
      this.latestStateId = state.gameStateId
      return
    }
    if (state.gameStateId <= this.latestStateId) {
      return
    }
    this.latestStateId = state.gameStateId
    for (const event of projectGameEvents(previous, state)) {
      // A match can open after the opponent has already acted. Only an
      // explicit action is evidence here. There is no earlier table to diff.
      if (opening && event.kind !== 'action' && event.kind !== 'scheme') {
        continue
      }
      if (event.kind === 'scheme') {
        this.schemes.push({ stateId: state.gameStateId, grpId: event.card.grpId })
      }
      for (const parts of logParts(event, state.viewerSeatId, state.tables.players.size)) {
        this.entries.push({
          id: this.nextId++,
          stateId: state.gameStateId,
          turn: state.turn.turnNumber,
          ownAction:
            event.kind === 'action' && event.seatId === state.viewerSeatId ? event.verb : undefined,
          parts,
        })
      }
    }
    this.entries = this.entries.slice(-GAME_LOG_LIMIT)
  }

  *schemeIds() {
    for (const item of this.schemes) {
      yield item.grpId
    }
  }

  lastScheme(meta: ReadonlyMap<number, Partial<CardMeta>>, throughStateId = this.latestStateId) {
    let index = this.schemes.length - 1
    while (index >= 0 && this.schemes[index]!.stateId > throughStateId) {
      index--
    }
    const item = this.schemes[index]
    if (!item) {
      return undefined
    }
    const card = meta.get(item.grpId)
    return { name: card?.name ?? 'Scheme', rules: card?.rulesText ?? undefined }
  }

  snapshot(
    meta: ReadonlyMap<number, Partial<CardMeta>>,
    throughStateId = this.latestStateId,
    afterId = -1,
  ): GameLogEntry[] {
    const visible =
      throughStateId >= this.latestStateId
        ? this.entries
        : this.entries.filter((entry) => entry.stateId <= throughStateId)
    return visible
      .filter((entry) => entry.id > afterId)
      .map(({ id, turn, parts, stateId, ownAction }) => ({
        ownAction,
        stateId,
        grpId: parts.find((part) => typeof part !== 'string')?.grpId,
        id,
        turn,
        text: parts
          .map((part) =>
            typeof part === 'string' ? part : (meta.get(part.grpId)?.name ?? 'a card'),
          )
          .join(''),
      }))
  }
}
