import {
  FriendHostCloseSchema,
  FriendRoomSchema,
  type FriendHostClose,
  type FriendRelayEvent,
} from '@contract/wire-schemas'
import { greStore } from '@engine/runtime/gre-store'
import { readJson } from '@shared/api/decoding'
import { markPlayed } from '@shared/home'
import { TableHealth } from '@features/table/table-health'
import { FriendGame } from './friend-game'
import {
  FriendLink,
  type Choice,
  type Format,
  type FriendDeck,
  type Incoming,
  type LinkFailure,
} from './friend-link'

export type CloseReason =
  LinkFailure | 'failed' | 'ownInvite' | 'guest-left' | 'away' | 'left' | 'claimed'
export type RoomState = {
  reason?: CloseReason
  host: boolean
  phase: 'choose' | 'connecting' | 'waiting' | 'loading' | 'playing' | 'finished' | 'closed'
  format: Format
  invite?: string
  expiresAt?: number
  connected: boolean
  away: boolean
  claimable: boolean
  loan: string | null
  mine: Choice | null
  theirs: Choice | null
  round: number
  finalTitle?: string
  error?: string
}

const noVotes = { mine: null, theirs: null }
const selectionError =
  'We couldn’t start the game with those decks. Check your list or try a starter deck.'

const TWO = { seats: 2, people: 2 }

export class FriendRoom {
  private state: RoomState
  private listeners = new Set<() => void>()
  private link = new FriendLink(
    (message) => this.receive(message),
    (error) => {
      // `unavailable` is as often an old invite, and `host-left` a friend who closed the room.
      if (error !== 'unavailable' && error !== 'host-left') {
        this.health.failed('connection')
      }
      this.end(error)
    },
  )
  private game = new FriendGame(this.link.send, () => this.end('failed'))
  /** Only a guest's: nothing on the live site hosts a two-player room any more. */
  private health = new TableHealth()
  private checkId = 0
  private check?: (result: unknown) => void
  private decks?: [string, string]
  private selected?: FriendDeck
  private loan?: FriendDeck
  private stopWatching?: () => void

  constructor(host: boolean) {
    this.state = {
      host,
      phase: host ? 'choose' : 'connecting',
      format: 'commander',
      connected: false,
      away: false,
      claimable: false,
      loan: null,
      round: 0,
      ...noVotes,
    }
  }

  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private update(patch: Partial<RoomState>) {
    this.state = { ...this.state, ...patch }
    for (const notify of this.listeners) {
      notify()
    }
  }

  open(code?: string) {
    if (code !== undefined) {
      this.link.connect(code)
    }
    this.stopWatching = greStore.subscribe(() => {
      if (this.state.phase === 'playing' && greStore.gameOver) {
        this.update({ phase: 'finished' })
      }
    })
  }

  async host(format: Format, deck: FriendDeck, loan?: FriendDeck) {
    if (!this.state.host || this.state.phase !== 'choose') {
      return
    }
    this.selected = deck
    this.loan = loan
    this.update({ format, loan: loan?.name ?? null, phase: 'connecting', error: undefined })
    if (this.state.invite) {
      this.update({ phase: 'waiting' })
      this.lobby()
      return
    }
    try {
      const response = await fetch('/api/friends/rooms', { method: 'POST' })
      if (!response.ok) {
        const error =
          response.status === 409
            ? 'You’re already hosting a game. Close that table before starting another.'
            : response.status === 429
              ? 'You’ve created several links. Wait a minute before making another.'
              : response.status === 401
                ? 'Allow cookies for this site and reload to create an invite link.'
                : response.status === 503
                  ? 'All private tables are in use. Try again in a few minutes.'
                  : 'We couldn’t create a link. Try again in a minute.'
        this.update({ phase: 'choose', error })
        return
      }
      const { code, expiresAt } = await readJson(response, FriendRoomSchema)
      if (this.stopWatching) {
        this.update({ invite: location.origin + '/play/friend#' + code, expiresAt })
        this.link.connect(code)
      }
    } catch {
      this.update({
        phase: 'choose',
        error: 'We couldn’t create a link. Check your connection and try again.',
      })
    }
  }

  checkDeck = async (text: string, _gameType: string | undefined, importing: boolean) => {
    if (this.state.host) {
      return this.game.checkDeck(text, importing)
    }
    if (text.length > 100_000 || !this.state.connected) {
      return null
    }
    this.check?.(null)
    return new Promise<unknown>((resolve) => {
      const timer = window.setTimeout(() => this.check?.(null), 90_000)
      this.check = (result) => {
        window.clearTimeout(timer)
        this.check = undefined
        resolve(result)
      }
      this.link.send({ kind: 'check', id: ++this.checkId, text, importing })
    })
  }

  join(deck: FriendDeck | null) {
    if (this.state.host || this.state.phase !== 'choose') {
      return
    }
    this.link.send({ kind: 'ready', deck })
    this.update({ phase: 'loading', error: undefined })
  }

  private lobby() {
    this.link.send({
      kind: 'lobby',
      format: this.state.format,
      loan: this.state.loan,
      error: Boolean(this.state.error),
    })
  }

  private async relay(event: FriendRelayEvent) {
    const { host, phase, round, format, mine } = this.state
    switch (event.type) {
      case 'ready':
        if (host !== (event.role === 'host')) {
          this.end('ownInvite')
        } else if (host) {
          this.update({ phase: 'waiting' })
        }
        break
      case 'peer-joined':
        this.update({ connected: true, away: false })
        if (host) {
          if (phase === 'playing') {
            this.game.invite(format)
          } else if (phase === 'finished') {
            this.link.send({
              kind: 'finished',
              format,
              round,
              hostVote: mine,
              hostResult: greStore.authoritativeSnapshot().outcome?.viewerResult ?? 'unknown',
            })
          } else if (phase === 'waiting') {
            this.lobby()
          } else if (phase === 'choose') {
            this.link.send({ kind: 'reset' })
          }
        }
        break
      case 'peer-left':
        this.update({ connected: false, away: true, theirs: null })
        if (phase === 'playing') {
          await this.game.detach()
        }
        break
      case 'guest-expired':
        if (phase === 'playing') {
          this.update({ claimable: true })
        } else {
          this.end('away')
        }
    }
  }

  private async receive(message: Incoming) {
    if ('type' in message) {
      await this.relay(message)
      return
    }
    const { host, phase, round } = this.state
    if (
      'round' in message &&
      message.kind !== 'start' &&
      message.kind !== 'finished' &&
      message.round !== round
    ) {
      return
    }
    switch (message.kind) {
      case 'leave':
        this.end('guest-left')
        break
      case 'check':
        if (host && phase === 'waiting') {
          const result = await this.game
            .checkDeck(message.text, message.importing)
            .catch(() => null)
          this.link.send({ kind: 'checked', id: message.id, result })
        }
        break
      case 'checked':
        if (!host && message.id === this.checkId) {
          this.check?.(message.result)
        }
        break
      case 'lobby':
        if (!host && phase !== 'playing') {
          this.game.reset()
          this.update({
            format: message.format,
            loan: message.loan,
            phase: 'choose',
            error: message.error ? selectionError : undefined,
            ...noVotes,
          })
        }
        break
      case 'ready':
        if (host && phase === 'waiting' && this.selected) {
          const deck = message.deck ?? this.loan
          if (deck) {
            this.decks = [this.selected.list, deck.list]
            await this.start()
          }
        }
        break
      case 'loading':
        if (!host && phase !== 'playing') {
          this.health.open(round + 1, this.state.format, true, TWO)
          this.update({ phase: 'loading' })
        }
        break
      case 'start':
        if (!host && message.round > round && (phase === 'loading' || phase === 'connecting')) {
          this.health.open(message.round, message.format, phase === 'loading', TWO)
          this.game.join(message.round, message.format, message.matchId, this.health.attemptId)
          markPlayed()
          this.update({
            phase: 'playing',
            finalTitle: undefined,
            round: message.round,
            format: message.format,
            ...noVotes,
          })
        }
        break
      case 'catalog':
      case 'cards':
      case 'frame':
        await this.game.receive(message)
        break
      case 'finished':
        if (!host && phase === 'connecting') {
          this.update({
            phase: 'finished',
            format: message.format,
            round: message.round,
            theirs: message.hostVote,
            finalTitle: { win: 'Defeat', loss: 'Victory', draw: 'Draw', unknown: 'Game over' }[
              message.hostResult
            ],
          })
        }
        break
      case 'vote':
        if (phase === 'finished' || phase === 'playing') {
          this.update({ theirs: message.choice })
          await this.agree()
        }
        break
      case 'change':
        if (host && phase === 'finished') {
          this.change()
        }
        break
      case 'reset':
        if (!host) {
          this.health.close()
          this.game.reset()
          this.update({ phase: 'waiting', ...noVotes })
        }
        break
    }
  }

  private async start() {
    if (!this.decks) {
      return
    }
    const { round, format } = this.state
    this.update({ phase: 'loading', ...noVotes })
    this.link.send({ kind: 'loading' })
    try {
      await this.game.start(round + 1, format, this.decks)
      if (this.state.phase === 'loading') {
        markPlayed()
        this.update({ phase: 'playing', round: round + 1 })
        this.game.invite(format)
      }
    } catch {
      if (this.state.phase === 'loading') {
        this.change(selectionError)
      }
    }
  }

  vote(choice: Choice) {
    if (this.state.phase === 'finished' && this.state.connected) {
      this.update({ mine: choice })
      this.link.send({ kind: 'vote', choice, round: this.state.round })
      void this.agree()
    }
  }

  private async agree() {
    const { mine, theirs, host, phase } = this.state
    if (host && phase === 'finished' && mine && mine === theirs && this.decks) {
      if (mine === 'swap') {
        this.decks = [this.decks[1], this.decks[0]]
      }
      await this.start()
    }
  }

  change(error?: string) {
    if (!error && this.state.phase !== 'finished') {
      return
    }
    if (this.state.host) {
      this.game.reset()
      this.decks = undefined
      this.update({ phase: 'choose', error, ...noVotes })
      this.link.send({ kind: 'reset' })
    } else {
      this.link.send({ kind: 'change', round: this.state.round })
    }
  }

  leave() {
    if (!this.state.host) {
      this.link.send({ kind: 'leave' })
    }
    this.end('left')
  }

  claim() {
    if (this.state.claimable) {
      this.end('claimed')
    }
  }

  private end(reason: CloseReason) {
    const signal = this.hostClose(reason)
    this.update({ phase: 'closed', away: false, connected: false, reason })
    this.shutdown(signal)
  }

  /** Where the host's table was and why it closed: no codes, decks or game content. */
  private hostClose(reason: CloseReason | 'close'): FriendHostClose | undefined {
    const { host, phase, round } = this.state
    const cause = FriendHostCloseSchema.shape.cause.safeParse(reason)
    if (!host || phase === 'closed' || !cause.success) {
      return undefined
    }
    const stage =
      phase === 'loading' || phase === 'playing' || phase === 'finished' ? phase : 'lobby'
    return { stage, cause: cause.data, games: Math.min(round, 999) }
  }

  /** Page exit or unmount: a reload, closed tab or navigation away. */
  dispose = () => this.shutdown(this.hostClose('close'))

  private shutdown(signal?: FriendHostClose) {
    this.check?.(null)
    this.stopWatching?.()
    this.stopWatching = undefined
    this.link.close(signal)
    this.game.dispose()
  }
}
