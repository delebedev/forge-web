import { reportNearby } from '@engine/runtime/nearby-health'

type Route = 'direct' | 'forwarded'
type Purpose = 'join' | 'return' | 'reconnect'

/** One guest per link. A channel can open before the host admits the seat. */
export class NearbyGuest {
  private pending?: { purpose: Purpose; at: number; previous?: Route }
  private route?: Route
  private since = 0
  private connected = 0
  private resumed = false
  private shown = false
  private acted = false

  open(returning: boolean) {
    this.pending = { purpose: returning ? 'return' : 'join', at: Date.now() }
  }

  changed(direct: boolean) {
    if (this.route) {
      this.route = direct ? 'direct' : 'forwarded'
    }
  }

  seated(direct: boolean, inGame: boolean) {
    if (!this.pending) {
      return
    }
    const { purpose, at, previous } = this.pending
    this.pending = undefined
    this.route = direct ? 'direct' : 'forwarded'
    this.shown = this.acted = false
    this.connected = Date.now()
    this.since = at
    this.resumed = purpose !== 'join' && inGame
    reportNearby(
      { event: 'nearby.seat', purpose, previous, result: 'seated', route: this.route },
      at,
    )
  }

  lost() {
    if (this.route) {
      reportNearby({ event: 'nearby.drop', route: this.route }, this.connected)
      this.pending = { purpose: 'reconnect', previous: this.route, at: Date.now() }
      this.route = undefined
    }
  }

  close(result: 'failed' | 'left') {
    if (this.pending) {
      const { purpose, previous, at } = this.pending
      reportNearby({ event: 'nearby.seat', purpose, previous, result }, at)
      this.pending = undefined
    }
    this.route = undefined
  }

  /** One board per new source. Rejoining can show the same game again. */
  deal() {
    if (this.shown) {
      this.since = Date.now()
      this.resumed = false
    }
    this.shown = this.acted = false
  }

  play = (result: 'board' | 'action') => {
    const { route, resumed } = this
    if (!route || (result === 'board' ? this.shown : !this.shown || this.acted)) {
      return
    }
    if (result === 'board') {
      this.shown = true
    } else {
      this.acted = true
    }
    reportNearby({ event: 'nearby.play', route, result, resumed }, this.since)
  }
}
