import { reportNearby } from '@engine/runtime/nearby-health'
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
  private readonly started = Date.now()
  private adopting = false

  constructor(on: Exchange) {
    this.on = on
    this.adopt = on.adopt
    this.timer = setTimeout(() => this.failure('timeout'), EXCHANGE_MS)
    if (on.host) {
      try {
        this.start().offer()
      } catch {
        this.fail()
      }
    }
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
    try {
      this.adopting = true
      if (this.adopt?.(channel)) {
        return this.finish('connected')
      }
    } catch {
      // The adopter can decline when its route has gone away.
    }
    this.adopting = false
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

  private readonly fail = () => this.failure('failed')

  private failure(result: 'failed' | 'timeout') {
    if (!this.stopped) {
      this.finish(result)
      this.on.show('failed')
    }
  }

  close(reason: 'camera' | 'failed' | 'cancelled' = 'cancelled') {
    if (!this.adopting) {
      this.finish(reason)
    }
  }

  private finish(result: 'connected' | 'failed' | 'timeout' | 'camera' | 'cancelled') {
    if (this.stopped) {
      return
    }
    this.stopped = true
    reportNearby(
      {
        event: 'nearby.pair',
        purpose: this.on.purpose,
        role: this.on.host ? 'host' : 'guest',
        scanned: !this.scanning,
        result,
      },
      this.started,
    )
    clearTimeout(this.timer)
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
