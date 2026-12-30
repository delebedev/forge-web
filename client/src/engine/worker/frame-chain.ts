import type { GreFrameBatch } from '../runtime/gre-frame-source'

/**
 * Everything the engine sent up to one moment, as one hash of its own bytes. It says nothing about
 * how a page draws the game, so a later page can still check it. A version belongs to the way the
 * hash is made: change that and the version changes too.
 */
export type FrameCheck = { version: 1; frames: string }

/** A 64-bit hash in two lanes, each of which a change of any one byte always changes. */
export function frameDigest(bytes: Uint8Array): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (const byte of bytes) {
    a = Math.imul(a ^ byte, 2654435761)
    b = Math.imul(b ^ byte, 1597334677)
    a ^= a >>> 15
    b ^= b >>> 13
  }
  return [a, b].map((lane) => (lane >>> 0).toString(16).padStart(8, '0')).join('')
}

/** Adds frames in the order they arrive; the check covers all of them and their order. */
export class FrameChain {
  /** Null once a frame came without its bytes: nothing can be checked from there on. */
  private frames: string | null = ''

  add({ messages, digest }: Pick<GreFrameBatch, 'messages' | 'digest'>): void {
    // The reply to a settings change can arrive on either side of an answer sent right after it.
    if (messages.every((message) => message.setSettingsResp)) {
      return
    }
    this.frames =
      this.frames == null || !digest
        ? null
        : frameDigest(new TextEncoder().encode(this.frames + digest))
  }

  check(): FrameCheck | undefined {
    return this.frames ? { version: 1, frames: this.frames } : undefined
  }
}
