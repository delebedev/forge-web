import type {
  GreFailurePhase,
  GreFrameBatch,
  GreFrameSink,
  GreFrameSource,
} from './gre-frame-source'
import { decodeMessage } from '@engine/wire/gre-proto'
import { frameDigest } from '@engine/worker/frame-chain'

/** A single connection carrying the match service's GRE byte stream. */
export class RemoteMatchSource implements GreFrameSource {
  readonly canSend = true
  readonly fixedLibraryPickDestinations: boolean
  private sink: GreFrameSink | null = null
  private open = false
  private closed = false
  private retired = false
  private delivery = Promise.resolve()
  private readonly sendBytes: (bytes: Uint8Array) => void
  private readonly observeBatch?: (messages: GreFrameBatch['messages']) => void

  constructor(
    sendBytes: (bytes: Uint8Array) => void,
    options: {
      observeBatch?: (messages: GreFrameBatch['messages']) => void
      fixedLibraryPickDestinations?: boolean
    } = {},
  ) {
    this.sendBytes = sendBytes
    this.observeBatch = options.observeBatch
    this.fixedLibraryPickDestinations = options.fixedLibraryPickDestinations === true
  }

  start(sink: GreFrameSink): void {
    if (this.retired || this.closed) {
      throw new Error('Match source is retired')
    }
    this.sink = sink
    this.open = true
    sink.onOpen()
  }

  stop(): void {
    this.retired = true
    this.open = false
    this.sink = null
  }

  get isOpen(): boolean {
    return this.open
  }
  get isRetired(): boolean {
    return this.retired
  }

  send(bytes: Uint8Array): void {
    if (!this.open || this.retired) {
      throw new Error('Match source is closed')
    }
    this.sendBytes(bytes)
  }

  /** The engine took `bytes` with its random stream at `random`, when known. */
  inputArrived(bytes: Uint8Array, random: number | undefined): void {
    if (!this.retired) {
      this.sink?.onInputArrived?.(bytes, random)
    }
  }

  receiveFrame(bytes: Uint8Array): void {
    if (this.retired || this.closed) {
      return
    }
    this.delivery = this.delivery.then(() => this.deliver(bytes))
  }

  flush(): Promise<void> {
    return this.delivery
  }

  receiveError(): void {
    if (!this.retired) {
      this.sink?.onError(undefined, 'transport')
    }
  }

  receiveClose(): void {
    if (this.retired || this.closed) {
      return
    }
    this.closed = true
    this.open = false
    this.delivery = this.delivery.then(() => {
      if (!this.retired) {
        this.sink?.onClose()
      }
    })
  }

  private async deliver(bytes: Uint8Array): Promise<void> {
    if (this.retired) {
      return
    }
    let batch: GreFrameBatch = { byteLength: 0, messages: [] }
    let failure: { error: unknown; phase: GreFailurePhase } | undefined
    try {
      batch.byteLength = bytes.byteLength
      const wrapper = await decodeMessage('MatchServiceToClientMessage', bytes)
      batch = {
        byteLength: bytes.byteLength,
        digest: frameDigest(bytes),
        authenticated: wrapper.authenticateResponse != null,
        messages: wrapper.greToClientEvent?.greToClientMessages ?? [],
      }
    } catch (error) {
      failure = { error, phase: 'decode' }
    }
    if (this.retired) {
      return
    }
    try {
      this.observeBatch?.(batch.messages)
      this.sink?.onBatch(batch)
    } catch (error) {
      failure = { error, phase: 'apply' }
    }
    if (failure && !this.retired) {
      this.sink?.onError(failure.error, failure.phase)
    }
  }
}
