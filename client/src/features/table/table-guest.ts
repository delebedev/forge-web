/** A guest's side of the game: the board is fed by the host's page, and card details come from its engine. */
import { greStore } from '@engine/runtime/gre-store'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import { RemoteMatchSource } from '@engine/runtime/remote-match-source'
import type { CardMeta } from '@engine/state/gre-view-types'
import { deckFormatFor, type TablePeer } from '@contract/table-wire'
import { localStore } from '@shared/browser-storage'
import type { TablePacket } from './table-link'
import { GuestAnswers, type AnswerIssue } from './guest-answers'

const HOST_SEAT = 1
const CATALOG_PAGE = 80
const CATALOG_WAIT_MS = 15_000
/** The host's engine may still be loading when the first list arrives. */
const CHECK_WAIT_MS = 90_000
/** This browser's latest seat in a game that statistics count: a reload or another tab takes it back. */
const COUNTED_KEY = 'forge-table-counted'

export class TableGuest {
  private readonly send: (packet: TablePacket) => boolean
  private readonly answers: GuestAnswers
  private source?: RemoteMatchSource
  private stopWatching?: () => void
  private held = true
  private request = 0
  private waiting = new Map<number, (answer: unknown) => void>()
  /** The game this page is in; 0 for none. */
  game = 0

  constructor(
    send: (seat: number, packet: TablePacket) => boolean,
    rejoin: () => void,
    answerIssue: (issue: AnswerIssue, waitMs?: number) => void,
    nearbyGraceMs: () => number,
  ) {
    this.send = (packet) => send(HOST_SEAT, packet)
    this.answers = new GuestAnswers(rejoin, answerIssue, nearbyGraceMs)
  }

  private ask(packet: (id: number) => TablePacket, wait: number): Promise<unknown> {
    const id = ++this.request
    return new Promise((resolve) => {
      const answer = (value: unknown) => {
        clearTimeout(timer)
        this.waiting.delete(id)
        resolve(value)
      }
      const timer = setTimeout(() => answer(null), wait)
      this.waiting.set(id, answer)
      this.send(packet(id))
    })
  }

  checkDeck(text: string, importing: boolean): Promise<unknown> {
    return text.length > 100_000
      ? Promise.resolve(null)
      : this.ask((id) => ({ kind: 'check', id, text, importing }), CHECK_WAIT_MS)
  }

  join(
    { game, player, format, matchId, receipts }: Extract<TablePeer, { kind: 'play' }>,
    attemptId: string,
  ): void {
    this.reset()
    this.game = game
    this.held = false
    const seat = `${matchId}:${player}`
    const counted = localStore.getItem(COUNTED_KEY) === seat
    localStore.setItem(COUNTED_KEY, seat)
    const source = new RemoteMatchSource((bytes, answerTo) => {
      if (answerTo !== undefined) {
        return this.answers.send(
          !!receipts,
          answerTo,
          (id) =>
            !this.held && this.send({ kind: 'frame', game, bytes, ...(id && { answer: id }) }),
        )
      }
      return this.send({ kind: 'frame', game, bytes }) ? undefined : false
    })
    this.source = source
    greStore.connectSource(source, {
      matchId,
      gameType: deckFormatFor(format),
      ...(format === 'commander-2hg' && { twoHeadedGiant: true }),
      ...(format === 'commander-archenemy' && { archenemy: true }),
      attemptId,
      privateMatch: true,
      ...(counted ? {} : { tableRole: 'guest' as const }),
      viewerSeat: player,
      fetchCardMeta: async (ids) => {
        const cards = new Map<number, CardMeta>()
        const unavailable: number[] = []
        for (let at = 0; at < ids.length && this.source === source; at += CATALOG_PAGE) {
          const page = ids.slice(at, at + CATALOG_PAGE)
          const answer = await this.ask(
            (id) => ({ kind: 'catalog', id, ids: page }),
            CATALOG_WAIT_MS,
          )
          if (answer == null) {
            unavailable.push(...page)
            continue
          }
          for (const [id, card] of parseGreCardMeta(answer)) {
            cards.set(id, card)
          }
        }
        return unavailable.length ? { cards, unavailable } : cards
      },
    })
    this.stopWatching = greStore.subscribe(() =>
      this.answers.advanced(() => greStore.decisionHorizon?.respId),
    )
  }

  receive(packet: TablePacket): void {
    switch (packet.kind) {
      case 'receipt':
        if (packet.game === this.game) {
          this.answers.received(packet.answer)
        }
        break
      case 'frame':
        if (packet.game === this.game) {
          this.source?.receiveFrame(packet.bytes)
        }
        break
      case 'checked':
        this.waiting.get(packet.id)?.(packet.result)
        break
      case 'cards':
        this.waiting.get(packet.id)?.(packet.unavailable ? null : packet.cards)
    }
  }

  /** The board no longer takes answers; card details may still arrive. */
  holdAnswers() {
    this.held = true
    this.answers.interrupted()
  }

  /** The host's page or this one lost its connection, and what was asked over it. */
  unanswered(): void {
    this.holdAnswers()
    for (const answer of [...this.waiting.values()]) {
      answer(null)
    }
  }

  reset(): void {
    this.game = 0
    this.unanswered()
    this.stopWatching?.()
    this.stopWatching = undefined
    if (this.source) {
      this.source = undefined
      greStore.clearSession()
    }
  }
}
