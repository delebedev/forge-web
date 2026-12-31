import { NearbyChannel } from './nearby-channel'
import { CodeReader, makeCode, readCode, type PairSeat } from './nearby-code'

export type PairProgress = 'connecting' | 'failed' | string[]
export type StartPair = (
  seat: number,
  game: number,
  show: (progress: PairProgress) => void,
) => Pick<NearbyPair, 'scan' | 'close'> | undefined

/** A single two-way scan. The live route owns the channel only after adoption succeeds. */
export class NearbyPair {
  private readonly reader = new CodeReader()
  private channel?: NearbyChannel
  private offer?: string
  private scanning = true
  private stopped = false
  private timer?: ReturnType<typeof setTimeout>
  private readonly scope: PairSeat
  private readonly host: boolean
  private readonly show: (progress: PairProgress) => void
  private readonly adopt: (channel: NearbyChannel) => boolean

  constructor(
    scope: PairSeat,
    host: boolean,
    show: (progress: PairProgress) => void,
    adopt: (channel: NearbyChannel) => boolean,
  ) {
    this.scope = scope
    this.host = host
    this.show = show
    this.adopt = adopt
    this.timer = setTimeout(this.fail, 90_000)
    if (host) {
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
      open: () => {
        if (this.stopped || !this.adopt(channel)) {
          return this.fail()
        }
        this.channel = undefined
        this.close()
      },
    })
    this.channel = channel
    return channel
  }

  private async display(sdp?: string) {
    const code = await makeCode(this.scope, sdp ?? '', this.offer)
    if (this.stopped) {
      return
    }
    if (this.host) {
      this.offer = code.id
    }
    this.show(code.frames)
  }

  scan(text: string) {
    if (!this.scanning || this.stopped || (this.host && !this.offer)) {
      return
    }
    const { code, hint } = this.reader.read(text)
    if (!code) {
      return hint
    }
    this.scanning = false
    this.show('connecting')
    void readCode(this.scope, code, this.offer)
      .then((sdp) => {
        if (this.stopped) {
          return
        }
        if (this.host) {
          this.channel?.accept({ type: 'answer', sdp })
        } else {
          this.offer = code.id
          this.start().accept({ type: 'offer', sdp })
        }
      })
      .catch(this.fail)
    return undefined
  }

  private readonly fail = () => {
    if (!this.stopped) {
      this.close()
      this.show('failed')
    }
  }

  close() {
    this.stopped = true
    clearTimeout(this.timer)
    this.channel?.close()
  }
}
