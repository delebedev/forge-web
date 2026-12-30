import { BrowserEngine } from '@engine/worker/browser-engine'
import type { BrowserFriendMatch } from '@engine/worker/friend-match'
import { RemoteMatchSource } from '@engine/runtime/remote-match-source'
import { greStore } from '@engine/runtime/gre-store'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import type { CardMeta } from '@engine/state/gre-view-types'
import type { Format, Packet } from './friend-link'

type Send = (packet: Packet) => void

/** Only the host has a game. A reconnect replaces the guest's source and
 * authenticates again, leaving the host source and the engine untouched. */
export class FriendGame {
  private engine?: BrowserEngine
  private host?: BrowserFriendMatch
  private guest?: RemoteMatchSource
  private send: Send
  private fail: () => void
  private round = 0
  private request = 0
  private attached = false
  private pending = new Map<number, (cards: Map<number, CardMeta>) => void>()

  constructor(send: Send, fail: () => void) {
    this.send = send
    this.fail = fail
  }

  private getEngine() {
    return (this.engine ??= new BrowserEngine(({ event }) => {
      if (event === 'error' && this.host) {
        this.fail()
      }
    }))
  }

  async checkDeck(text: string, importing: boolean) {
    return this.getEngine().checkDecklist(text, undefined, importing)
  }

  async start(round: number, gameType: Format, decks: [string, string]) {
    this.reset()
    this.round = round
    const engine = this.getEngine()
    const match = await engine.createFriendMatch(
      decks,
      [1, 2],
      crypto.getRandomValues(new Int32Array(1))[0] & 0x7fffffff,
      gameType,
      (_seat, bytes) => {
        if (round === this.round && this.attached) {
          this.send({ kind: 'frame', round, bytes })
        }
      },
      crypto.randomUUID(),
    )
    if (this.round !== round) {
      return
    }
    this.host = match
    greStore.connectSource(match.source, {
      matchId: match.matchId,
      gameType,
      privateMatch: true,
      viewerSeat: 1,
      fetchCardMeta: (ids) => engine.fetchCardMeta(ids),
    })
  }

  invite(gameType: Format) {
    if (this.host) {
      this.attached = true
      this.send({ kind: 'start', round: this.round, format: gameType, matchId: this.host.matchId })
    }
  }

  async detach() {
    if (this.attached) {
      this.attached = false
      await this.host?.detachGuest(2)
    }
  }

  join(round: number, gameType: Format, matchId: string, attemptId: string) {
    this.reset()
    this.round = round
    this.guest = new RemoteMatchSource((bytes) => this.send({ kind: 'frame', round, bytes }))
    greStore.connectSource(this.guest, {
      matchId,
      gameType,
      attemptId,
      privateMatch: true,
      viewerSeat: 2,
      fetchCardMeta: (ids) => this.catalog(round, ids),
    })
  }

  private async catalog(round: number, ids: number[]) {
    const result = new Map<number, CardMeta>()
    for (let i = 0; i < ids.length && this.round === round; i += 80) {
      const id = ++this.request
      const rows = await new Promise<Map<number, CardMeta>>((resolve) => {
        const timer = window.setTimeout(() => {
          this.pending.delete(id)
          resolve(new Map())
        }, 15000)
        this.pending.set(id, (cards) => {
          window.clearTimeout(timer)
          resolve(cards)
        })
        this.send({ kind: 'catalog', round, id, ids: ids.slice(i, i + 80) })
      })
      for (const [key, card] of rows) {
        result.set(key, card)
      }
    }
    return result
  }

  async receive(packet: Extract<Packet, { kind: 'catalog' | 'cards' | 'frame' }>) {
    if (this.round !== packet.round) {
      return
    }
    switch (packet.kind) {
      case 'frame':
        if (this.host && this.attached) {
          await this.host.receiveGuest(2, packet.bytes)
        } else {
          this.guest?.receiveFrame(packet.bytes)
        }
        break
      case 'catalog':
        if (this.host && this.engine && this.attached) {
          const cards = Object.fromEntries(await this.host.guestCardMeta(2, packet.ids))
          this.send({ kind: 'cards', round: packet.round, id: packet.id, cards })
        }
        break
      case 'cards':
        this.pending.get(packet.id)?.(parseGreCardMeta(packet.cards))
        this.pending.delete(packet.id)
    }
  }

  reset() {
    this.round = 0
    this.attached = false
    for (const resolve of this.pending.values()) {
      resolve(new Map())
    }
    this.pending.clear()
    if (this.host || this.guest) {
      this.host = undefined
      this.guest = undefined
      greStore.clearSession()
    }
  }

  dispose() {
    this.reset()
    this.engine?.dispose()
    this.engine = undefined
  }
}
