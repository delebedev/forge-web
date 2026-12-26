import type { GreFrameSink, GreFrameSource } from '../runtime/gre-frame-source'

export class FakeSource implements GreFrameSource {
  canSend: boolean = false
  sink: GreFrameSink | null = null
  isOpen = true
  sent: Uint8Array[] = []
  stopped = false
  failSends = false

  start(sink: GreFrameSink): void {
    this.sink = sink
  }
  stop(): void {
    this.stopped = true
    this.isOpen = false
  }
  send(bytes: Uint8Array): void {
    if (this.failSends) {
      throw new Error('send failed')
    }
    this.sent.push(bytes)
  }
}
