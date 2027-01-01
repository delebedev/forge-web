/** The host's game: one match in this page's engine, with the guests' pages playing through the relay. */
import { deckFormatFor, type TableEvent, type TableSeat } from '@contract/table-wire'
import { copiesOver, copyLoadBlocked } from '@engine/runtime/match-copies'
import { GameReleases } from '@engine/runtime/game-releases'
import { HostJournal } from '@engine/worker/host-journal'
export { forgetHostGame } from '@engine/worker/host-journal'
import { gameHealth } from '@engine/runtime/game-health'
import { greStore } from '@engine/runtime/gre-store'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { buildGreWrapper } from '@engine/wire/gre-proto'
import { ClientMessageType } from '@engine/generated/gre'
import { BrowserDeckRejected, BrowserEngine } from '@engine/worker/browser-engine'
import { assetWaitState } from '@engine/worker/browser-runtime'
import type { BrowserFriendMatch } from '@engine/worker/friend-match'
import { ANALYTICS_RELEASE, statsId } from '@shared/observability/analytics'
import { featureGates } from '@shared/release/feature-gates'
import { hostFault } from './table-health'
import type { HostRestoreTrace } from './host-restore-trace'
import type { TablePacket } from './table-link'

export type Deal = Extract<TableEvent, { type: 'deal' }>
export type HostEngine = Pick<
  BrowserEngine,
  'checkDecklist' | 'createFriendMatch' | 'fetchCardMeta' | 'dispose' | 'releaseId'
>
type Guest = {
  player: number
  /** The connection this guest's board was built on; 0 before the first. */
  link: number
  /** Frames flow only between `play` and the next drop. */
  attached: boolean
  gone: boolean
}

/** No connection has this number, so the guest is joined afresh. */
const STALE_LINK = -1

export class TableHost {
  private readonly send: (seat: number, packet: TablePacket) => void
  private readonly crashed: (error?: unknown) => void
  private readonly makeEngine: typeof browserEngine
  private readonly noteChanged?: () => void
  private readonly downloadWaiting?: (waiting: boolean) => void
  private engine?: HostEngine
  private restoredEngine = false
  private match?: BrowserFriendMatch
  private journal?: HostJournal
  private restore?: HostRestoreTrace
  private readonly code?: string

  get matchId(): string | undefined {
    return this.match?.matchId
  }

  get engineBuild(): string | undefined {
    return this.engine?.releaseId
  }

  activeOperation = () =>
    this.engine instanceof BrowserEngine ? this.engine.activeOperation() : null

  private format: Deal['format'] = 'commander'
  private guests = new Map<number, Guest>()
  /** This page's own connection; packets to every guest may be missing after a new one. */
  private link = 0
  /** The game being dealt or played; 0 for none. */
  game = 0

  constructor(
    send: (seat: number, packet: TablePacket) => void,
    crashed: (error?: unknown) => void,
    makeEngine = browserEngine,
    code?: string,
    noteChanged?: () => void,
    downloadWaiting?: (waiting: boolean) => void,
  ) {
    this.send = send
    this.crashed = crashed
    this.makeEngine = makeEngine
    this.code = code
    this.noteChanged = noteChanged
    this.downloadWaiting = downloadWaiting
  }

  private getEngine(gameId?: string, copyId?: string): HostEngine {
    const savedEngine = gameId ? this.journal?.savedEngine : undefined
    const copyStopped =
      !!this.code && (savedEngine ? copyLoadBlocked(copyId, 'table') : copiesOver(copyId, 'table'))
    const images =
      !!this.code &&
      !copyStopped &&
      (gameId ? featureGates.forGame(gameId) : featureGates.nextGame()).isOn('match_copies_3')
    if (gameId && !images) {
      this.journal?.skipCopies(copyStopped ? 'after-failure' : 'disabled')
    }
    // A deck check can warm the worker before the game receives its gate answer.
    if (
      savedEngine ||
      (gameId && this.engine instanceof BrowserEngine && this.engine.images !== images)
    ) {
      this.engine?.dispose()
      this.engine = undefined
      this.restoredEngine = !!savedEngine
    }
    return (this.engine ??= this.makeEngine(
      (error) => {
        // While a game is still being dealt, `start` reports the failure.
        if (this.match) {
          this.crashed(error)
        }
      },
      images,
      savedEngine,
      this.noteChanged,
      this.downloadWaiting,
    ))
  }

  checkDeck(text: string, importing: boolean): Promise<unknown> {
    return this.getEngine().checkDecklist(text, undefined, importing)
  }

  /** Resolves to whether this game now runs, or to why not and whose deck the engine refused. */
  async start(
    { game, format, players, resume }: Deal,
    matchId: string,
    attemptId: string,
    restore?: HostRestoreTrace,
  ): Promise<'started' | 'stale' | (ReturnType<typeof hostFault> & { player?: number })> {
    this.reset()
    this.restore = restore
    this.game = game
    this.format = format
    const guests = new Map<number, Guest>()
    const people: number[] = []
    players.forEach(({ seat, person }, index) => {
      if (person) {
        people.push(index + 1)
        if (index) {
          guests.set(seat, { player: index + 1, link: 0, attached: false, gone: false })
        }
      }
    })
    const seatOf = new Map([...guests].map(([seat, { player }]) => [player, seat]))
    // Without a wait: the lobby has asked (`TableRoom.hear`), and people are waiting for the deal.
    const gameId = statsId({ attemptId })!
    // Without a code nothing of the game is kept here, so it meets no gate.
    featureGates.startGame(this.code ? gameId : undefined)
    const decks = players.map(({ deck }) => deck.list)
    let seed = crypto.getRandomValues(new Int32Array(1))[0]! & 0x7fffffff
    gameHealth.engineAsked()
    try {
      if (this.code) {
        const journal = await HostJournal.open(
          this.code,
          {
            game,
            format,
            decks,
            people,
            seed,
            matchId,
            attemptId,
            seats: players.map(({ seat }) => seat),
          },
          !!resume,
          restore?.progress,
        )
        if (this.game !== game) {
          journal.close()
          return 'stale'
        }
        this.journal = journal
        seed = journal.setup.seed
        matchId = journal.setup.matchId
      }
      // Gate answers belong to this page's attempt. The crash marker follows the original deal.
      const copyId = statsId({ attemptId: this.journal?.setup.attemptId ?? attemptId })!
      const engine = this.getEngine(gameId, copyId)
      const match = await engine.createFriendMatch(
        decks,
        people,
        seed,
        format,
        (player, bytes) => {
          const seat = seatOf.get(player)
          if (seat !== undefined && this.game === game && guests.get(seat)?.attached) {
            this.send(seat, { kind: 'frame', game, bytes })
          }
        },
        matchId,
        this.journal,
      )
      if (this.game !== game) {
        return 'stale'
      }
      this.match = match
      this.guests = guests
      if (
        this.journal &&
        engine instanceof BrowserEngine &&
        engine.images &&
        !copiesOver(copyId, 'table')
      ) {
        this.journal.enableCopies(
          copyId,
          () => greStore.turnNumber,
          () => engine.copyMatch(match.source),
        )
      }
      greStore.connectSource(match.source, {
        matchId: match.matchId,
        gameType: deckFormatFor(format),
        ...(format === 'commander-2hg' && { twoHeadedGiant: true }),
        ...(format === 'commander-archenemy' && { archenemy: true }),
        privateMatch: true,
        attemptId,
        replayAttemptId: resume ? this.journal?.setup.attemptId : undefined,
        tableRole: resume ? undefined : 'host',
        people,
        seed,
        seat1Deck: decks[0],
        seat2Deck: decks[1],
        ...(decks.length > 2 ? { additionalAiDecks: decks.slice(2) } : {}),
        frontendBuild: ANALYTICS_RELEASE,
        engineBuild: engine.releaseId,
        viewerSeat: 1,
        fetchCardMeta: (ids) => engine.fetchCardMeta(ids),
      })
      return 'started'
    } catch (error) {
      if (this.game !== game) {
        return 'stale'
      }
      restore?.progress.failed(error)
      this.reset()
      const fault = hostFault(error)
      return error instanceof BrowserDeckRejected ? { ...fault, player: error.seat } : fault
    }
  }

  /** Follows the table: rejoins whoever has a new connection, and concedes for whoever left. */
  async follow(seats: readonly TableSeat[]): Promise<void> {
    const { match, game } = this
    const mine = seats.find(({ host }) => host)?.link ?? 0
    if (mine !== this.link) {
      this.link = mine
      for (const guest of this.guests.values()) {
        guest.link = guest.link && STALE_LINK
      }
    }
    if (!match) {
      return
    }
    await Promise.all(
      seats.map(async ({ seat, connected, link, left, player }) => {
        const guest = this.guests.get(seat)
        // A person who took the seat after the game holds no player in it.
        if (!guest || guest.gone || player !== guest.player) {
          return
        }
        if (left) {
          guest.gone = true
          guest.attached = false
          await this.concede(game, match, guest.player)
        } else if (!connected) {
          guest.attached = false
        } else if (link !== guest.link) {
          const first = guest.link === 0
          guest.link = link
          guest.attached = false
          if (!first) {
            await match.detachGuest(guest.player)
          }
          if (this.game === game && guest.link === link && !guest.gone) {
            guest.attached = true
            this.send(seat, {
              kind: 'play',
              game,
              player: guest.player,
              format: this.format,
              matchId: match.matchId,
              receipts: true,
              hostRestoreRef: this.restore?.boardTrace?.pageRef,
            })
          }
        }
      }),
    ).catch((error: unknown) => {
      // The engine drops a finished or stopped game's work; only a running game can break.
      if (this.game === game && !greStore.gameOver) {
        throw error
      }
    })
  }

  /** Nobody is connected as this player any more, so the host connects once more and concedes. */
  private async concede(game: number, match: BrowserFriendMatch, player: number): Promise<void> {
    await match.detachGuest(player)
    const messages = [
      ...(await buildBootstrapMessages(match.matchId, player)),
      await buildGreWrapper({
        type: ClientMessageType.ConcedeReq,
        systemSeatId: player,
        gameStateId: 0,
        concedeReq: { scope: 1, gameNumber: 1 },
      }),
    ]
    for (const message of messages) {
      if (this.game !== game) {
        return
      }
      await this.guestSent(match, player, message)
    }
  }

  private guestSent(match: BrowserFriendMatch, player: number, bytes: Uint8Array): Promise<void> {
    greStore.recordGuestInput(player, bytes)
    return match.receiveGuest(player, bytes).catch((error: unknown) => {
      // A host must not silently drop a guest move the journal could not commit.
      if (this.journal && this.match === match && !greStore.gameOver) {
        this.crashed(error)
      }
      throw error
    })
  }

  async receive(seat: number, packet: TablePacket): Promise<void> {
    switch (packet.kind) {
      case 'frame': {
        const guest = this.guests.get(seat)
        if (packet.game === this.game && guest?.attached && this.match) {
          if (packet.answer !== undefined) {
            this.send(seat, { kind: 'receipt', game: packet.game, answer: packet.answer })
          }
          const restore = packet.answer === undefined ? undefined : this.restore
          await this.guestSent(this.match, guest.player, packet.bytes)
          if (restore && restore === this.restore) {
            restore.processed(guest.player)
          }
        }
        break
      }
      case 'check': {
        const result = await this.checkDeck(packet.text, packet.importing).catch(() => null)
        this.send(seat, { kind: 'checked', id: packet.id, result })
        break
      }
      case 'catalog': {
        const guest = this.guests.get(seat)
        const cards =
          guest?.attached && this.match
            ? await this.match.guestCardMeta(guest.player, packet.ids).catch(() => null)
            : null
        this.send(seat, {
          kind: 'cards',
          id: packet.id,
          cards: cards ? Object.fromEntries(cards) : {},
          ...(!cards && { unavailable: true }),
        })
      }
    }
  }

  reset(): void {
    this.restore = undefined
    this.journal?.close()
    this.journal = undefined
    // A rematch always uses the current release, even after loading a retained engine.
    if (this.restoredEngine) {
      this.engine?.dispose()
      this.engine = undefined
      this.restoredEngine = false
    }
    this.game = 0
    this.guests = new Map()
    if (this.match) {
      this.match = undefined
      greStore.clearSession()
    }
  }

  dispose(): void {
    this.reset()
    this.engine?.dispose()
    this.engine = undefined
  }
}

function browserEngine(
  crashed: (error?: unknown) => void,
  images = false,
  savedEngine?: string,
  noteChanged?: () => void,
  downloadWaiting?: (waiting: boolean) => void,
): HostEngine {
  return new BrowserEngine(
    ({ event, data }) => {
      if (noteChanged && (event === 'command-start' || event === 'reply')) {
        queueMicrotask(noteChanged)
      }
      gameHealth.engineEvent({ event, data })
      if (event === 'asset-wait') {
        downloadWaiting?.(assetWaitState(data) === 'waiting')
      }
      if (event === 'error') {
        crashed(data)
      } else if (event === 'ai-cut') {
        const { matchId, ordinal } = data as { matchId: string; ordinal: number }
        greStore.recordAiCut(matchId, ordinal)
      }
    },
    undefined,
    undefined,
    savedEngine ? () => new GameReleases().releaseFor(savedEngine) : undefined,
    undefined,
    images,
  )
}
