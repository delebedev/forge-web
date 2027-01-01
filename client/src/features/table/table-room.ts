/** One table session for ordinary hosts, their guests, and reserved draft duels. */
import { ForwardCodeSchema } from '@contract/forward-wire'
import type {
  TableCommand,
  TableDeck,
  TableEvent,
  TableSeat,
  TableState,
} from '@contract/table-wire'
import { greStore } from '@engine/runtime/gre-store'
import type { TablePeople } from '@features/match/people'
import { savedGuest } from './owned-save'
import { OwnedLink, createOwnedTable, cameraPairingSupported } from './owned-link'
import { localStore } from '@shared/browser-storage'
import type { CreateTableFn, TableEnd, TableLinkEnd, TableSession, TableView } from './session'
import { featureGates } from '@shared/release/feature-gates'
import { markPlayed } from '@shared/home'
import { TableGuest } from './table-guest'
import { hostFault, sizeOf, TableHealth } from './table-health'
import { TableHost, type Deal } from './table-host'
import { TableLink, type TablePacket } from './table-link'
import { TablePageNote } from './table-page-note'

const NAME_KEY = 'forge-table-name'
/** A guest who missed the last frames of a game stops waiting for them after this. */
const FINAL_BOARD_MS = 5_000

export const savedTableName = (): string => localStore.getItem(NAME_KEY) ?? ''

export const createTable: CreateTableFn = async (format, name) => {
  localStore.setItem(NAME_KEY, name)
  return createOwnedTable(format, name)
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
  private readonly link: TableLink | OwnedLink
  private readonly host: TableHost
  private readonly guest: TableGuest
  private readonly health = new TableHealth()
  private readonly pageNote = new TablePageNote(this.health)
  private joins = 0
  private named = false
  private reported = 0
  /** The host's connection as a guest last saw it; 0 while the host is away. */
  private hostLink = 0
  /** What the relay must know about the game, repeated when it may have been lost with a connection. */
  private news?: Extract<TableCommand, { type: 'started' | 'failed' | 'finished' }>
  private stopWatching?: () => void
  private finalBoard?: ReturnType<typeof setTimeout>

  joinedNearby = false
  readonly savedSeat?: TableSession['savedSeat']
  readonly inviteNearby?: OwnedLink['inviteNearby']
  readonly pairNearby?: OwnedLink['pairNearby']

  constructor(
    code: string,
    as = 1,
    makeHost?: ConstructorParameters<typeof TableHost>[2],
    page?: string,
  ) {
    const send = (seat: number, packet: TablePacket) => this.link.send(seat, packet)
    const owned = ForwardCodeSchema.safeParse(code).success
    const Link = owned ? OwnedLink : TableLink
    this.host = new TableHost(
      send,
      (error) => this.crash(error),
      makeHost,
      owned ? code : undefined,
      this.pageNote.changed,
      (downloadWaiting) => this.update({ downloadWaiting }),
    )
    this.guest = new TableGuest(
      send,
      () => this.link.rejoin(),
      (issue, waitMs) => this.pageNote.answerIssue(issue, waitMs),
      () => (this.link instanceof OwnedLink ? this.link.answerGraceMs : 0),
    )
    // A result the relay has not heard still belongs to the game it ended.
    this.link = new Link(
      code,
      as,
      () => this.host.game || (this.news?.game ?? 0),
      {
        event: (event) => this.hear(event),
        packet: (seat, packet) => this.receive(seat, packet),
        forwarding: (available) => this.update({ forwardingUnavailable: !available }),
        nearby: (nearby) => this.update({ nearby }),
        retrying: (hostUnavailable) => this.retrying(hostUnavailable),
        over: (reason) => {
          this.countLost(reason)
          this.end(reason)
        },
      },
      page,
    )
    this.health.link = this.link instanceof OwnedLink ? this.link : undefined
    if (this.link instanceof OwnedLink && cameraPairingSupported()) {
      const saved = savedGuest()
      if (saved?.code === code && saved.as === as) {
        this.savedSeat = saved
      }
      this.pairNearby = this.link.pairNearby
      this.inviteNearby = this.link.inviteNearby
    }
  }

  /** Both names came from the pod. A saved table name must not overwrite either one. */
  static forPod(code: string, page: string): TableRoom {
    const room = new TableRoom(code, 1, undefined, page)
    room.named = true
    return room
  }

  joinNearby(...args: Parameters<OwnedLink['joinNearby']>) {
    this.joinedNearby = this.link instanceof OwnedLink && this.link.joinNearby(...args)
    return this.joinedNearby
  }

  open(): void {
    this.stopWatching = greStore.subscribe(() => this.watchGame())
    this.link.open()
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

  private retrying(hostUnavailable = false): void {
    this.guest.unanswered()
    this.pageNote.interrupted()
    if (this.view.link !== 'over') {
      this.update({ link: 'retrying', hostUnavailable, rejoining: this.guest.game !== 0 })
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
    let { rejoining } = this.view
    if (hostLink !== this.hostLink) {
      this.hostLink = hostLink
      this.guest.unanswered()
      rejoining = this.guest.game !== 0
    }
    if (link === 'retrying') {
      this.repeatNews(table)
    }
    if (table.stage === 'lobby') {
      if (table.last?.game === this.guest.game) {
        this.guest.holdAnswers()
      }
      this.countLast(table)
    } else if (mine?.player && !mine.left) {
      const starts = table.stage === 'starting' || this.view.table !== null
      this.health.open(table.game, table.format, starts, sizeOf(table))
    }
    this.update({
      link: 'open',
      hostUnavailable: false,
      table,
      recovery: table.stage === 'lobby' ? undefined : this.view.recovery,
      rejoining: rejoining && table.stage !== 'lobby',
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
    if (mine?.host) {
      void this.host.follow(table.seats).catch((error) => this.crash(error))
    }
    if (table.stage === 'lobby') {
      // At most once a minute, and only while a feature of this page could be stopped.
      void featureGates.check()
      this.gameEnded(table)
    }
  }

  /** How this person's game ended, when their own board did not say. */
  private countLast({ last }: TableState): void {
    this.pageNote.stop()
    if (last && last.game === this.health.number) {
      if (last.how === 'failed') {
        this.health.failed(last.refused ? 'deck-rejected' : 'host')
      } else if (last.how === 'host-reloaded') {
        this.health.failed('host')
      } else if (last.how !== 'stopped' && this.view.screen !== 'game') {
        // Played to its end without this page, unless its board was over already.
        this.health.failed('connection')
      }
    }
    this.health.close()
  }

  /** The connection is gone for good. A table that was closed, or a seat given up, is no fault. */
  private countLost(reason: TableLinkEnd): void {
    if (reason === 'hostUnavailable') {
      if (this.view.table) {
        this.health.failed('host')
      }
      return
    }
    const broken = reason === 'lost' || reason === 'restart' || reason === 'protocol'
    if (broken && !this.view.table) {
      this.health.unreachable()
    } else if (broken || reason === 'gone' || (reason === 'hostLeft' && this.isHost)) {
      this.health.failed('connection')
    } else if (reason === 'hostLeft' && !this.hostLink) {
      this.health.failed('host')
    }
  }

  /** Leaving a game that is cut off gives up on it. */
  private countLeft(): void {
    if (this.view.link === 'retrying') {
      this.countLost('lost')
    } else if (this.view.link === 'open' && !this.hostLink) {
      this.health.failed('host')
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
          greStore.endUnseen()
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
    this.update({ screen: 'dealing', recovery: deal.resume ? 'restoring' : undefined })
    const { game } = deal
    const matchId = `browser-${crypto.randomUUID()}`
    this.health.open(game, deal.format, !deal.resume, sizeOf(this.view.table))
    if (!deal.resume) {
      this.health.stored(matchId)
    }
    const outcome = await this.host.start(deal, matchId, this.health.attemptId)
    if (outcome === 'stale') {
      return
    }
    if (outcome !== 'started') {
      this.health.failed(outcome.reason, outcome.runtime)
      if (deal.resume) {
        // An interrupted restore must not end the saved game for everyone.
        this.update({ recovery: 'failed' })
        return
      }
      this.report({ type: 'failed', game, player: outcome.player ?? null })
      return
    }
    if (deal.resume && this.host.matchId) {
      this.health.stored(this.host.matchId)
    }
    this.pageNote.start(
      {
        matchId: this.host.matchId ?? matchId,
        format: deal.format,
        tableRole: 'host',
        play: 'friends',
        seat: 1,
        tableSize: deal.players.length,
        engineBuild: this.host.engineBuild,
        ...(this.link instanceof OwnedLink && { ownedHost: true }),
      },
      this.host.activeOperation,
    )
    this.report({ type: 'started', game })
    this.enterGame(game)
    await this.host.follow(this.view.table?.seats ?? []).catch((error) => this.crash(error))
  }

  private enterGame(game: number): void {
    markPlayed()
    this.update({
      screen: 'game',
      recovery: undefined,
      rejoining: false,
      gameKey: `${game}:${++this.joins}`,
    })
  }

  private receive(seat: number, packet: TablePacket): void {
    if (this.isHost) {
      void this.host.receive(seat, packet).catch(() => undefined)
    } else if (packet.kind === 'play') {
      clearTimeout(this.finalBoard)
      this.finalBoard = undefined
      // The board is drawn anew from here, so a stopped feature can go.
      featureGates.applyStops()
      this.health.open(packet.game, packet.format, false, sizeOf(this.view.table))
      this.health.stored(packet.matchId)
      this.guest.join(packet, this.health.attemptId)
      this.pageNote.start({
        matchId: packet.matchId,
        format: packet.format,
        tableRole: 'guest',
        play: this.link instanceof OwnedLink ? this.link.guestEntry : 'friends',
        seat: packet.player,
        tableSize: sizeOf(this.view.table)?.seats,
      })
      this.enterGame(packet.game)
    } else {
      this.guest.receive(packet)
    }
  }

  /** The host's own board says when the game is over, and who won. */
  private watchGame(): void {
    if (greStore.gameOver || (this.guest.game && greStore.viewerOut)) {
      this.guest.holdAnswers()
      this.pageNote.stop()
    }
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
    // The relay missed that the game began, and a game that broke later is not a failed start.
    if (this.reported === game && stage === 'starting') {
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
  start = (groupStart?: string) => this.command({ type: 'start', groupStart })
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

  tryNearby = () => {
    if (
      this.link instanceof OwnedLink &&
      this.view.link === 'open' &&
      this.view.table?.stage === 'lobby'
    ) {
      this.link.tryNearby()
    }
  }

  leave = () => {
    this.pageNote.stop('left')
    this.countLeft()
    if (this.view.link === 'open') {
      this.sayGoodbye()
      return
    }
    if (this.link instanceof OwnedLink) {
      this.link.giveUp()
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

  /** A failed host can still reopen the last saved decision. Relay-owned duels have no local save. */
  private crash(error?: unknown): void {
    const { game } = this.host
    if (!game || this.reported === game) {
      return
    }
    this.reported = game
    this.pageNote.stop()
    const { reason, runtime } = hostFault(error)
    this.health.failed(reason, runtime)
    this.host.dispose()
    if (this.link instanceof OwnedLink && this.view.table?.stage === 'playing') {
      this.news = undefined
      this.update({ screen: 'dealing', recovery: 'failed', people: nobody })
      return
    }
    this.update({ screen: 'dealing', people: nobody })
    this.report({ type: 'failed', game, player: null })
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

  private disconnect(pagehide = false): void {
    this.guest.unanswered()
    this.pageNote.stop(pagehide ? 'pagehide' : undefined)
    clearTimeout(this.finalBoard)
    this.stopWatching?.()
    this.stopWatching = undefined
    this.link.close()
  }

  /** Also a page exit or unmount: the seat stays, and this person can come back to it. */
  dispose = (pagehide = false) => {
    this.disconnect(pagehide)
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
