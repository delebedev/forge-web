/** `TableSession` over the relay: the table as the relay says it is, and this page's side of the game. */
import {
  TableCodeSchema,
  TableDeckSchema,
  TableNameSchema,
  type TableCommand,
  type TableDeck,
  type TableEvent,
  type TableSeat,
  type TableState,
} from '@contract/table-wire'
import { z } from 'zod'
import { FriendStatusSchema } from '@contract/wire-schemas'
import { greStore } from '@engine/runtime/gre-store'
import type { TablePeople } from '@features/match/people'
import { readJson } from '@shared/api/decoding'
import { localStore, sessionStore } from '@shared/browser-storage'
import type { CreateTableFn, TableEnd, TableSession, TableView } from './session'
import { markPlayed } from '@shared/home'
import { TableGuest } from './table-guest'
import { TableHost, type Deal } from './table-host'
import { TableLink, type TablePacket } from './table-link'

function draftDeckKey(tableCode: string): string {
  return `forge:draft-table:${tableCode}`
}

const DraftDeckHandoffSchema = z.object({ player: TableNameSchema, deck: TableDeckSchema })
type DraftDeckHandoff = z.infer<typeof DraftDeckHandoffSchema>

export function handOffDraftDeck(tableCode: string, handoff: DraftDeckHandoff): boolean {
  return sessionStore.setItem(draftDeckKey(tableCode), JSON.stringify(handoff))
}

function pendingDraftDeck(tableCode: string): DraftDeckHandoff | undefined {
  try {
    const deck: unknown = JSON.parse(sessionStore.getItem(draftDeckKey(tableCode)) ?? 'null')
    return DraftDeckHandoffSchema.safeParse(deck).data
  } catch {
    return undefined
  }
}

const NAME_KEY = 'forge-table-name'
/** A guest who missed the last frames of a game stops waiting for them after this. */
const FINAL_BOARD_MS = 5_000

export function savedTableName(): string {
  return localStore.getItem(NAME_KEY) ?? ''
}

export const createTable: CreateTableFn = async (format, name) => {
  localStore.setItem(NAME_KEY, name)
  try {
    if (format === 'draft') {
      // A draft can open the table directly, before the table page has acquired its relay cookie.
      const status = await fetch('/api/friends/status', { cache: 'no-store' })
      if (!status.ok || !(await readJson(status, FriendStatusSchema)).enabled) {
        return { problem: 'unavailable' }
      }
    }
    const response = await fetch('/api/friends/tables', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format, name }),
    })
    if (response.ok) {
      return { code: (await readJson(response, TableCodeSchema)).code }
    }
    switch (response.status) {
      case 409:
        return { problem: 'busy', code: (await readJson(response, TableCodeSchema)).code }
      case 401:
        return { problem: 'cookies' }
      case 429:
        return { problem: 'slow-down' }
      case 503:
        return { problem: 'capacity' }
      default:
        return { problem: 'unavailable' }
    }
  } catch {
    return { problem: 'unavailable' }
  }
}

const nobody: TablePeople = { names: new Map(), computers: new Set(), away: new Set() }

export class TableRoom implements TableSession {
  private view: TableView = {
    link: 'connecting',
    table: null,
    screen: 'lobby',
    gameKey: '',
    people: nobody,
  }
  private listeners = new Set<() => void>()
  private readonly code: string
  private readonly link: TableLink
  private readonly host: TableHost
  private readonly guest: TableGuest
  private draftDeckLink?: number
  private joins = 0
  private named = false
  private reported = 0
  /** The host's connection as a guest last saw it; 0 while the host is away. */
  private hostLink = 0
  /** What the relay must know about the game, repeated when it may have been lost with a connection. */
  private news?: Extract<TableCommand, { type: 'started' | 'failed' | 'finished' }>
  private stopWatching?: () => void
  private finalBoard?: ReturnType<typeof setTimeout>

  constructor(code: string, as = 1, makeHost?: ConstructorParameters<typeof TableHost>[2]) {
    this.code = code
    const send = (seat: number, packet: TablePacket) => this.link.send(seat, packet)
    this.host = new TableHost(send, () => this.crash(), makeHost)
    this.guest = new TableGuest(send)
    // A result the relay has not heard still belongs to the game it ended.
    this.link = new TableLink(code, as, () => this.host.game || (this.news?.game ?? 0), {
      event: (event) => this.hear(event),
      packet: (seat, packet) => this.receive(seat, packet),
      retrying: () => this.retrying(),
      over: (reason) => this.end(reason),
    })
  }

  open(): void {
    this.stopWatching = greStore.subscribe(() => this.watchGame())
    this.link.connect()
  }

  snapshot = () => this.view
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private update(patch: Partial<TableView>): void {
    this.view = { ...this.view, ...patch }
    for (const notify of this.listeners) {
      notify()
    }
  }

  private me(table = this.view.table): TableSeat | undefined {
    return table?.seats[table.you - 1]
  }

  /** Other people's game would end with this page. */
  get runsGame(): boolean {
    return this.view.link !== 'over' && this.view.table?.stage === 'playing' && this.isHost
  }

  private get isHost(): boolean {
    return this.me()?.host === true
  }

  private retrying(): void {
    this.guest.unanswered()
    if (this.view.link !== 'over') {
      this.update({ link: 'retrying' })
    }
  }

  private hear(event: TableEvent): void {
    if (this.view.end === 'leaving') {
      this.sayGoodbye()
      return
    }
    if (event.type === 'deal') {
      void this.deal(event)
      return
    }
    const { table } = event
    const mine = this.me(table)
    const { screen, link } = this.view
    const host = table.seats.find((seat) => seat.host)
    const hostLink = host?.connected ? host.link : 0
    if (hostLink !== this.hostLink) {
      this.hostLink = hostLink
      this.guest.unanswered()
    }
    if (link === 'retrying') {
      this.repeatNews(table)
    }
    this.update({
      link: 'open',
      table,
      people: table.stage === 'lobby' ? this.view.people : peopleAt(table, this.view),
      screen:
        screen === 'game' ? screen : table.stage === 'lobby' || mine?.left ? 'lobby' : 'dealing',
    })
    if (!this.named) {
      this.named = true
      const name = savedTableName()
      if (name && name !== mine?.name) {
        this.command({ type: 'name', name })
      }
    }
    if (mine && table.format === 'draft' && table.stage === 'lobby' && mine.connected) {
      const handoff = pendingDraftDeck(this.code)
      if (handoff && this.draftDeckLink === mine.link && mine.deck === handoff.deck.name) {
        sessionStore.removeItem(draftDeckKey(this.code))
      } else if (handoff && this.draftDeckLink !== mine.link) {
        this.draftDeckLink = mine.link
        if (handoff.player !== mine.name) {
          this.rename(handoff.player)
        }
        this.pickDeck(handoff.deck)
      }
    }
    if (mine?.host) {
      void this.host.follow(table.seats).catch(() => this.crash())
    }
    if (table.stage === 'lobby') {
      this.gameEnded(table)
    }
  }

  /** The relay's table is a lobby again. Whoever sees a final board keeps it until they go back. */
  private gameEnded({ last }: TableState): void {
    if (this.view.screen !== 'game' || greStore.gameOver) {
      return
    }
    if (last?.how === 'won' || last?.how === 'computers' || last?.how === 'draw') {
      this.finalBoard ??= setTimeout(() => {
        this.finalBoard = undefined
        if (!greStore.gameOver && this.view.table?.stage === 'lobby') {
          this.backToTable()
        }
      }, FINAL_BOARD_MS)
    } else {
      this.backToTable()
    }
  }

  private async deal(deal: Deal): Promise<void> {
    clearTimeout(this.finalBoard)
    this.finalBoard = undefined
    this.update({ screen: 'dealing' })
    const outcome = await this.host.start(deal)
    const { game } = deal
    if (outcome === 'stale') {
      return
    }
    if (outcome !== 'started') {
      this.report({ type: 'failed', game, player: outcome.player ?? null })
      return
    }
    this.report({ type: 'started', game })
    this.enterGame(game)
    await this.host.follow(this.view.table?.seats ?? []).catch(() => this.crash())
  }

  private enterGame(game: number): void {
    markPlayed()
    this.update({ screen: 'game', gameKey: `${game}:${++this.joins}` })
  }

  private receive(seat: number, packet: TablePacket): void {
    if (this.isHost) {
      void this.host.receive(seat, packet).catch(() => undefined)
    } else if (packet.kind === 'play') {
      clearTimeout(this.finalBoard)
      this.finalBoard = undefined
      this.guest.join(packet)
      this.enterGame(packet.game)
    } else {
      this.guest.receive(packet)
    }
  }

  /** The host's own board says when the game is over, and who won. */
  private watchGame(): void {
    const { game } = this.host
    if (!game || this.reported === game || !greStore.gameOver) {
      return
    }
    this.reported = game
    const { viewerResult, winningTeamId = 0 } = greStore.outcome ?? {}
    // A host who lost to nobody was the last person in: the game ends without the computers playing it out.
    const winner = winningTeamId || (viewerResult === 'loss' ? 'computers' : null)
    this.report({ type: 'finished', game, winner })
  }

  private report(news: NonNullable<TableRoom['news']>): void {
    this.news = news
    this.command(news)
  }

  /** The relay takes a result only for a game it knows has started. */
  private repeatNews({ game, stage }: TableState): void {
    const { news } = this
    if (news?.game !== game || stage === 'lobby') {
      return
    }
    if (news.type === 'finished' && stage === 'starting') {
      this.command({ type: 'started', game })
    }
    this.command(news)
  }

  private command(command: TableCommand): void {
    this.link.command(command)
  }

  rename = (name: string) => {
    localStore.setItem(NAME_KEY, name)
    this.command({ type: 'name', name })
  }
  pickDeck = (deck: TableDeck | null) => this.command({ type: 'deck', deck })
  setReady = (ready: boolean) => this.command({ type: 'ready', ready })
  checkDeck = (text: string, _gameType: string | undefined, importing: boolean) => {
    if (this.isHost) {
      return this.host.checkDeck(text, importing)
    }
    return this.view.link === 'open' && this.hostLink
      ? this.guest.checkDeck(text, importing)
      : Promise.resolve(null)
  }
  concede = () => void greStore.concede()
  setSeat = (seat: number, to: 'open' | 'closed') => this.command({ type: 'seat', seat, to })
  seatComputer = (seat: number, deck: TableDeck) => this.command({ type: 'computer', seat, deck })
  remove = (seat: number) => this.command({ type: 'remove', seat })
  start = () => this.command({ type: 'start' })
  stopGame = () => this.command({ type: 'stop', game: this.view.table?.game ?? 0 })

  backToTable = () => {
    const stage = this.view.table?.stage
    if (this.view.link === 'over') {
      this.dispose()
      this.update({ screen: 'lobby', people: nobody })
      return
    }
    if (stage === 'playing' && !greStore.gameOver) {
      return
    }
    this.host.reset()
    this.guest.reset()
    this.update({ screen: stage === 'lobby' ? 'lobby' : 'dealing', people: nobody })
  }

  leave = () => {
    if (this.view.link === 'open') {
      this.sayGoodbye()
      return
    }
    // The table must hear it, or it waits for somebody who will not return.
    this.host.dispose()
    this.guest.reset()
    this.news = undefined
    this.update({ link: 'over', end: 'leaving', screen: 'lobby', people: nobody })
  }

  private sayGoodbye(): void {
    this.command({ type: this.isHost ? 'close' : 'leave' })
    this.end('left')
  }

  private crash(): void {
    if (this.view.link !== 'over') {
      this.command({ type: 'close' })
      this.end('crashed')
    }
  }

  /** A board stays up, cut off from the table, until the person closes it. */
  private end(reason: TableEnd): void {
    if (this.view.link === 'over' && this.view.end !== 'leaving') {
      return
    }
    const screen = this.view.screen === 'game' && reason !== 'left' ? 'game' : 'lobby'
    this.update({ link: 'over', end: reason, screen })
    if (screen === 'game') {
      this.disconnect()
    } else {
      this.dispose()
    }
  }

  private disconnect(): void {
    clearTimeout(this.finalBoard)
    this.stopWatching?.()
    this.stopWatching = undefined
    this.link.close()
  }

  /** Also a page exit or unmount: the seat stays, and this person can come back to it. */
  dispose = () => {
    this.disconnect()
    this.host.dispose()
    this.guest.reset()
  }
}

function peopleAt({ game, seats }: TableState, previous: TableView): TablePeople {
  const players = seats.flatMap((seat) =>
    seat.player === null ? [] : [{ ...seat, id: seat.player }],
  )
  const numbers = (which: (seat: TableSeat) => boolean) =>
    new Set(players.filter(which).map(({ id }) => id))
  return {
    names:
      previous.table?.game === game && previous.people.names.size
        ? previous.people.names
        : new Map(players.map(({ id, name }) => [id, name ?? `Player ${id}`])),
    computers: numbers(({ kind }) => kind === 'computer'),
    away: numbers(({ kind, connected, left }) => kind === 'person' && !connected && !left),
  }
}
