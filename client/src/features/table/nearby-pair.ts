import { nearbyHealth } from '@engine/runtime/game-health'
import { NearbyChannel } from './nearby-channel'
import { CodeReader, makeCode, readCode, type PairSeat, type ScannedCode } from './nearby-code'

export type PairProgress = 'connecting' | 'failed' | string[]
export type PairAttempt = Pick<NearbyExchange, 'scan' | 'close'>
export type StartPair = (
  seat: number,
  game: number,
  show: (progress: PairProgress) => void,
) => PairAttempt | undefined
export type AdoptNearbyChannel = (channel: NearbyChannel) => boolean

interface Exchange {
  purpose: 'join' | 'return'
  host: boolean
  show(progress: PairProgress): void
  read(text: string): { code?: ScannedCode; hint?: string }
  encode(sdp: string): Promise<string[]>
  decode(
    code: ScannedCode,
  ): Promise<{ sdp: string; prepare?: () => Promise<AdoptNearbyChannel | undefined> }>
  adopt?: AdoptNearbyChannel
}

const EXCHANGE_MS = 90_000

/** A single two-way scan. The live route owns the channel only after adoption succeeds. */
export class NearbyExchange {
  private readonly on: Exchange
  private readonly timer: ReturnType<typeof setTimeout>
  private channel?: NearbyChannel
  private adopt?: AdoptNearbyChannel
  private offered = false
  private scanning = true
  private stopped = false
  private connected = false
  private readonly started = Date.now()

  constructor(on: Exchange) {
    this.on = on
    this.adopt = on.adopt
    this.timer = setTimeout(() => {
      this.close('timeout')
      this.on.show('failed')
    }, EXCHANGE_MS)
    globalThis.addEventListener?.('pagehide', this.hide)
    if (on.host) {
      try {
        this.start().offer()
      } catch {
        this.fail()
      }
    }
  }

  /** The page can go without an unmount. One the browser kept offers a new try. */
  private readonly hide = () => {
    this.close()
    this.on.show('failed')
  }

  private start() {
    const channel = new NearbyChannel({
      signal: ({ sdp }) => void this.display(sdp).catch(this.fail),
      packet: () => {},
      closed: this.fail,
      open: () => this.open(channel),
    })
    this.channel = channel
    return channel
  }

  private open(channel: NearbyChannel) {
    if (this.stopped) {
      return
    }
    // Adoption can make the table publish synchronously and dismiss the scanner.
    this.channel = undefined
    this.connected = true
    try {
      if (this.adopt?.(channel)) {
        return this.close()
      }
    } catch {
      // The adopter can decline when its route has gone away.
    }
    channel.close()
    this.fail()
  }

  private async display(sdp?: string) {
    const frames = await this.on.encode(sdp ?? '')
    if (!this.stopped) {
      this.offered = true
      this.on.show(frames)
    }
  }

  scan(text: string) {
    if (!this.scanning || this.stopped || (this.on.host && !this.offered)) {
      return
    }
    const { code, hint } = this.on.read(text)
    if (!code) {
      return hint
    }
    this.scanning = false
    this.on.show('connecting')
    void this.accept(code).catch(this.fail)
    return undefined
  }

  private async accept(code: ScannedCode) {
    const { sdp, prepare } = await this.on.decode(code)
    if (this.stopped) {
      return
    }
    if (prepare) {
      this.adopt = await prepare()
      if (this.stopped) {
        return
      }
      if (!this.adopt) {
        return this.fail()
      }
    }
    if (this.on.host) {
      this.channel?.accept({ type: 'answer', sdp })
    } else {
      this.start().accept({ type: 'offer', sdp })
    }
  }

  private readonly fail = () => {
    if (!this.stopped) {
      this.close('failed')
      this.on.show('failed')
    }
  }

  close(
    result: 'connected' | 'camera' | 'timeout' | 'failed' | 'cancelled' = this.connected
      ? 'connected'
      : 'cancelled',
  ) {
    if (!this.stopped) {
      const { purpose, host } = this.on
      const role = host ? 'host' : 'guest'
      const scanned = !this.scanning
      nearbyHealth({ event: 'nearby.pair', purpose, role, scanned, result }, this.started)
    }
    this.stopped = true
    clearTimeout(this.timer)
    globalThis.removeEventListener?.('pagehide', this.hide)
    this.channel?.close()
    this.channel = undefined
  }
}

/** Both screens already have the private credential for a returning seat. */
export class NearbyPair extends NearbyExchange {
  constructor(
    scope: PairSeat,
    host: boolean,
    show: (progress: PairProgress) => void,
    adopt: AdoptNearbyChannel,
  ) {
    const reader = new CodeReader()
    let offer: string | undefined
    super({
      purpose: 'return',
      host,
      show,
      adopt,
      read: (text) => reader.read(text),
      async encode(sdp) {
        const code = await makeCode(scope, sdp, offer)
        if (host) {
          offer = code.id
        }
        return code.frames
      },
      async decode(code) {
        const sdp = await readCode(scope, code, offer)
        if (!host) {
          offer = code.id
        }
        return { sdp }
      },
    })
  }
}
