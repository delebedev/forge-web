import type { GREToClientMessage } from '@engine/generated/gre'
import { greInput, type ReplayPlan } from '@engine/worker/browser-match-recovery'
import type { GreStartConfig } from './start'

/**
 * The browser match this browser was last playing, kept in IndexedDB as it is played so a reload,
 * a discarded tab or a closed and reopened window can resume it. The engine is deterministic
 * from the seed and decks, so the player's inputs rebuild the match; the checkpoint lets the
 * resume check that the rebuilt board is the one the player left.
 */

/** How long a saved match can still be resumed. */
export const SAVED_MATCH_TTL_MS = 24 * 60 * 60 * 1000

/** The request the player last answered, and the board they answered it on. */
export type SavedCheckpoint = {
  /** Inputs sent before the answer; the answer and any later inputs are the tail. */
  inputCount: number
  request: GREToClientMessage
  /** The highest game state id the player had seen. */
  stateId: number
  fingerprint: string
}

export type SavedMatchMeta = {
  attemptId: string
  /** The config the match started with, with its match id and engine build. */
  config: GreStartConfig & { attemptId: string; matchId: string }
  startedAt: number
  savedAt: number
  turn: number
  checkpoint: SavedCheckpoint | null
}

export type SavedMatch = SavedMatchMeta & {
  /** Every message the client sent, handshake included, in order. */
  inputs: Uint8Array[]
}

export interface SavedMatchStorage {
  load(): Promise<SavedMatch | null>
  /** Replaces whatever was saved with a new match and its inputs so far. */
  begin(meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void>
  append(attemptId: string, index: number, bytes: Uint8Array): Promise<void>
  update(meta: SavedMatchMeta): Promise<void>
  /** Removes the saved match, or only the one `attemptId` names. */
  remove(attemptId?: string): Promise<void>
}

/**
 * The replay that resumes a saved match: the player's inputs before their last answer, the
 * board that answer was given on to check, and the answer and later inputs sent once it checks
 * out. Handshake messages are left out; the replay sends its own.
 */
export async function savedPlan(saved: SavedMatch): Promise<ReplayPlan> {
  const checkpoint = saved.checkpoint
  const split = checkpoint ? Math.min(checkpoint.inputCount, saved.inputs.length) : 0
  const gameInputs = async (inputs: Uint8Array[]) => {
    const kept: Uint8Array[] = []
    for (const bytes of inputs) {
      if (await greInput(bytes)) {
        kept.push(bytes)
      }
    }
    return kept
  }
  return {
    engineBuild: saved.config.engineBuild,
    viewerSeatId: 1,
    prefix: await gameInputs(saved.inputs.slice(0, split)),
    target: checkpoint
      ? {
          request: checkpoint.request,
          stateId: checkpoint.stateId,
          fingerprint: checkpoint.fingerprint,
        }
      : null,
    tail: await gameInputs(saved.inputs.slice(split)),
  }
}

const DB_NAME = 'forge-saved-match'
const META = 'meta'
const INPUTS = 'inputs'
const CURRENT = 'current'

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
  })
}

/** One saved match at a time: `meta` holds it under `current`, `inputs` by `[attemptId, index]`. */
export class IndexedDbSavedMatches implements SavedMatchStorage {
  private db: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is unavailable'))
        return
      }
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(META)
        req.result.createObjectStore(INPUTS)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'))
      req.onblocked = () => reject(new Error('IndexedDB open blocked'))
    }).catch((error: unknown) => {
      this.db = null
      throw error
    })
    return this.db
  }

  private async write(run: (meta: IDBObjectStore, inputs: IDBObjectStore) => void): Promise<void> {
    const tx = (await this.open()).transaction([META, INPUTS], 'readwrite')
    run(tx.objectStore(META), tx.objectStore(INPUTS))
    await done(tx)
  }

  async load(): Promise<SavedMatch | null> {
    const tx = (await this.open()).transaction([META, INPUTS], 'readonly')
    const meta = (await request(tx.objectStore(META).get(CURRENT))) as SavedMatchMeta | undefined
    if (!meta) {
      return null
    }
    const range = IDBKeyRange.bound([meta.attemptId, 0], [meta.attemptId, Infinity])
    const stored = (await request(tx.objectStore(INPUTS).getAll(range))) as Uint8Array[]
    // Inputs are written in order, so a lost write can only shorten the tail.
    return { ...meta, inputs: stored }
  }

  begin(meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void> {
    return this.write((metaStore, inputStore) => {
      metaStore.put(meta, CURRENT)
      inputStore.clear()
      inputs.forEach((bytes, index) => inputStore.put(bytes, [meta.attemptId, index]))
    })
  }

  append(attemptId: string, index: number, bytes: Uint8Array): Promise<void> {
    return this.write((_meta, inputs) => inputs.put(bytes, [attemptId, index]))
  }

  update(meta: SavedMatchMeta): Promise<void> {
    return this.write((metaStore) => metaStore.put(meta, CURRENT))
  }

  async remove(attemptId?: string): Promise<void> {
    const db = await this.open()
    const tx = db.transaction([META, INPUTS], 'readwrite')
    const current = (await request(tx.objectStore(META).get(CURRENT))) as SavedMatchMeta | undefined
    if (current && (!attemptId || current.attemptId === attemptId)) {
      tx.objectStore(META).delete(CURRENT)
      tx.objectStore(INPUTS).clear()
    }
    await done(tx)
  }
}

/** For tests and browsers without IndexedDB. */
export class MemorySavedMatches implements SavedMatchStorage {
  saved: SavedMatch | null = null
  fail: Error | null = null

  private check(): void {
    if (this.fail) {
      throw this.fail
    }
  }

  async load(): Promise<SavedMatch | null> {
    this.check()
    return this.saved && { ...this.saved, inputs: [...this.saved.inputs] }
  }

  async begin(meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void> {
    this.check()
    this.saved = { ...meta, inputs: [...inputs] }
  }

  async append(attemptId: string, index: number, bytes: Uint8Array): Promise<void> {
    this.check()
    if (this.saved?.attemptId === attemptId && index === this.saved.inputs.length) {
      this.saved.inputs.push(bytes)
    }
  }

  async update(meta: SavedMatchMeta): Promise<void> {
    this.check()
    if (this.saved?.attemptId === meta.attemptId) {
      this.saved = { ...meta, inputs: this.saved.inputs }
    }
  }

  async remove(attemptId?: string): Promise<void> {
    this.check()
    if (!attemptId || this.saved?.attemptId === attemptId) {
      this.saved = null
    }
  }
}

export const savedMatches: SavedMatchStorage = new IndexedDbSavedMatches()
