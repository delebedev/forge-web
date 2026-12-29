import { readdirSync, statSync } from 'node:fs'
import { readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Logger } from '../platform/log.ts'
import { length, writeAtomic } from './files.ts'

// Replay storage logs keep the store's logger name.
const log = new Logger('forge.web.server.match.MatchReplayStore')

export class ReplayStorageCapacityExceeded extends Error {
  constructor() {
    super('Replay storage quota is exhausted')
  }
}

/**
 * Bytes used under the storage root against the configured total. Every write and removal under the root goes
 * through here, so usage stays current between maintenance passes.
 */
export class ReplayQuota {
  readonly maxBytes: number
  private readonly root: string
  bytesUsed: number
  private ready = false

  constructor(root: string, maxBytes: number) {
    this.root = root
    this.maxBytes = maxBytes
    // Unmeasured storage counts as full.
    this.bytesUsed = maxBytes
    try {
      this.bytesUsed = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .reduce((sum, entry) => sum + statSync(join(root, entry.name)).size, 0)
      this.ready = true
    } catch (cause) {
      log.error('Replay storage measurement failed', {}, cause)
    }
  }

  requireReady() {
    if (!this.ready) {
      throw new Error('Replay storage usage is unavailable')
    }
  }

  /** Records a change made outside `write` and `delete`, such as an append in place. */
  adjust(bytes: number) {
    this.bytesUsed += bytes
  }

  async write(file: string, bytes: Uint8Array) {
    const replacing = await length(file)
    await writeAtomic(file, bytes)
    this.bytesUsed += bytes.length - replacing
  }

  async delete(file: string) {
    let bytes: number
    try {
      bytes = (await stat(file)).size
    } catch {
      return
    }
    await unlink(file)
    this.bytesUsed -= bytes
  }

  /** Recounts every file under the root; a failure leaves storage unavailable until the next success. */
  async measure() {
    try {
      const entries = await readdir(this.root, { withFileTypes: true })
      let total = 0
      for (const entry of entries) {
        if (entry.isFile()) {
          total += await length(join(this.root, entry.name))
        }
      }
      this.bytesUsed = total
      this.ready = true
    } catch (cause) {
      this.ready = false
      throw cause
    }
  }

  /** Refuses `required` more bytes that do not fit; only archiving makes room. */
  reserve(required: number) {
    if (this.bytesUsed + required > this.maxBytes) {
      log.warn(
        `Replay storage full (requiredBytes=${required}, usedBytes=${this.bytesUsed}, maxBytes=${this.maxBytes})`,
      )
      throw new ReplayStorageCapacityExceeded()
    }
  }
}
