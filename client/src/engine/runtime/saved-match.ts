import type { GREToClientMessage } from '@engine/generated/gre'
import { replayInputs, replaySlice, type ReplayPlan } from '@engine/worker/browser-match-recovery'
import { withoutPastedName } from '@shared/cards/pasted-deck-id'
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
  /** Where the engine's random stream stood when the answer arrived, when known. */
  random?: number
}

export type SavedMatchMeta = {
  attemptId: string
  /** The config the match started with, with its match id and engine build. */
  config: GreStartConfig & { attemptId: string; matchId: string }
  /** The release whose page last wrote this save, and so its checkpoint's fingerprint. */
  savedBy?: string
  startedAt: number
  savedAt: number
  turn: number
  checkpoint: SavedCheckpoint | null
  /** Where the AI's time limit cut it off (see `ReplayPlan.aiCuts`); absent when unknown. */
  aiCuts?: number[]
}

export type SavedMatch = SavedMatchMeta & {
  /** Every message the client sent, handshake included, in order. */
  inputs: Uint8Array[]
}

/**
 * Another page replaced or removed the match this page was saving: it stops saving. `replacement`
 * is the attempt saved in its place, if any.
 */
export class SavedMatchReplaced extends Error {
  readonly replacement: string | undefined
  constructor(replacement?: string) {
    super('Another page replaced the saved match.')
    this.replacement = replacement
    this.name = 'SavedMatchReplaced'
  }
}

export interface SavedMatchStorage {
  load(): Promise<SavedMatch | null>
  /** Replaces whatever was saved with a new match and its inputs so far. */
  begin(meta: SavedMatchMeta, inputs: Uint8Array[], replacing?: SavedMatch): Promise<void>
  /** Claims the only trial for this saved attempt without modifying the save. */
  claimCrossBuild(saved: SavedMatch): Promise<boolean>
  /** Throws `SavedMatchReplaced` when the saved match is no longer `attemptId`'s; so does `update`. */
  append(attemptId: string, index: number, bytes: Uint8Array): Promise<void>
  update(meta: SavedMatchMeta): Promise<void>
  /** Removes the saved match, or only the one `attemptId` names. */
  remove(attemptId?: string): Promise<void>
}

/**
 * The replay that resumes a saved match: the player's inputs before their last answer, the
 * board that answer was given on to check, and the answer and later inputs sent once it checks
 * out. The replay makes its own handshakes, at the first and wherever the client resynced.
 */
export async function savedPlan(saved: SavedMatch): Promise<ReplayPlan> {
  const checkpoint = saved.checkpoint
  const split = checkpoint ? Math.min(checkpoint.inputCount, saved.inputs.length) : 0
  const inputs = await replayInputs(saved.inputs)
  return {
    engineBuild: saved.config.engineBuild,
    aiCuts: saved.aiCuts ?? null,
    viewerSeatId: 1,
    prefix: replaySlice(inputs, 0, split),
    target: checkpoint
      ? {
          request: checkpoint.request,
          stateId: checkpoint.stateId,
          fingerprint: checkpoint.fingerprint,
          random: checkpoint.random ?? null,
        }
      : null,
    tail: replaySlice(inputs, split),
  }
}

const DB_NAME = 'forge-saved-match'
const META = 'meta'
const INPUTS = 'inputs'
const CURRENT = 'current'
const CROSS_BUILD = 'cross-build'

function sameSave(current: SavedMatchMeta | undefined, saved: SavedMatch): boolean {
  return (
    current?.attemptId === saved.attemptId &&
    current.savedAt === saved.savedAt &&
    current.config.engineBuild === saved.config.engineBuild &&
    current.checkpoint?.random === saved.checkpoint?.random &&
    current.aiCuts?.length === saved.aiCuts?.length
  )
}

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

  /**
   * Runs `work` in one transaction, once more on a new connection when it fails. A browser may
   * close a connection under a live page (a storage error, a cleared site), and every later
   * transaction on it throws. `work` puts and deletes by key, so running it twice is safe.
   */
  private async transact<T>(
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T> {
    const attempt = async () => {
      const opening = this.open()
      const db = await opening
      try {
        return await work(db.transaction([META, INPUTS], mode))
      } catch (error) {
        if (!(error instanceof SavedMatchReplaced) && this.db === opening) {
          this.db = null
          db.close()
        }
        throw error
      }
    }
    try {
      return await attempt()
    } catch (error) {
      if (error instanceof SavedMatchReplaced) {
        throw error
      }
      // No match at all after a storage error: it was lost with it, not replaced by another page.
      return attempt().catch((second: unknown) => {
        throw second instanceof SavedMatchReplaced && !second.replacement ? error : second
      })
    }
  }

  load(): Promise<SavedMatch | null> {
    return this.transact('readonly', async (tx) => {
      const meta = (await request(tx.objectStore(META).get(CURRENT))) as SavedMatchMeta | undefined
      if (!meta) {
        return null
      }
      const range = IDBKeyRange.bound([meta.attemptId, 0], [meta.attemptId, Infinity])
      const stored = (await request(tx.objectStore(INPUTS).getAll(range))) as Uint8Array[]
      const { deckId, seat1Deck } = meta.config
      if (deckId) {
        meta.config.deckId = withoutPastedName(deckId, seat1Deck ?? '')
      }
      // Inputs are written in order, so a lost write can only shorten the tail.
      return { ...meta, inputs: stored }
    })
  }

  begin(meta: SavedMatchMeta, inputs: Uint8Array[], replacing?: SavedMatch): Promise<void> {
    return this.transact('readwrite', async (tx) => {
      if (replacing && !(await this.currentIs(tx, replacing))) {
        throw new SavedMatchReplaced()
      }
      const inputStore = tx.objectStore(INPUTS)
      tx.objectStore(META).put(meta, CURRENT)
      inputStore.clear()
      inputs.forEach((bytes, index) => inputStore.put(bytes, [meta.attemptId, index]))
      await done(tx)
    })
  }

  claimCrossBuild(saved: SavedMatch): Promise<boolean> {
    return this.transact('readwrite', async (tx) => {
      const meta = tx.objectStore(META)
      if (
        !(await this.currentIs(tx, saved)) ||
        (await request(meta.get(CROSS_BUILD))) === saved.attemptId
      ) {
        return false
      }
      meta.put(saved.attemptId, CROSS_BUILD)
      await done(tx)
      return true
    })
  }

  private async currentIs(tx: IDBTransaction, saved: SavedMatch): Promise<boolean> {
    const current = (await request(tx.objectStore(META).get(CURRENT))) as SavedMatchMeta | undefined
    return (
      sameSave(current, saved) &&
      (await request(tx.objectStore(INPUTS).count())) === saved.inputs.length
    )
  }

  append(attemptId: string, index: number, bytes: Uint8Array): Promise<void> {
    return this.writeOwn(attemptId, (_meta, inputs) => inputs.put(bytes, [attemptId, index]))
  }

  update(meta: SavedMatchMeta): Promise<void> {
    return this.writeOwn(meta.attemptId, (metaStore) => metaStore.put(meta, CURRENT))
  }

  /** Writes in the transaction that checks the saved match is still `attemptId`'s. */
  private writeOwn(
    attemptId: string,
    run: (meta: IDBObjectStore, inputs: IDBObjectStore) => void,
  ): Promise<void> {
    return this.transact('readwrite', async (tx) => {
      const meta = tx.objectStore(META)
      const current = (await request(meta.get(CURRENT))) as SavedMatchMeta | undefined
      if (current?.attemptId !== attemptId) {
        throw new SavedMatchReplaced(current?.attemptId)
      }
      run(meta, tx.objectStore(INPUTS))
      await done(tx)
    })
  }

  remove(attemptId?: string): Promise<void> {
    return this.transact('readwrite', async (tx) => {
      const meta = tx.objectStore(META)
      const current = (await request(meta.get(CURRENT))) as SavedMatchMeta | undefined
      if (current && (!attemptId || current.attemptId === attemptId)) {
        meta.delete(CURRENT)
        meta.delete(CROSS_BUILD)
        tx.objectStore(INPUTS).clear()
      }
      await done(tx)
    })
  }
}

/** In-memory storage for tests. */
export class MemorySavedMatches implements SavedMatchStorage {
  saved: SavedMatch | null = null
  private trial: string | undefined

  private own(attemptId: string): SavedMatch {
    if (this.saved?.attemptId !== attemptId) {
      throw new SavedMatchReplaced()
    }
    return this.saved
  }

  async load(): Promise<SavedMatch | null> {
    return this.saved && { ...this.saved, inputs: [...this.saved.inputs] }
  }

  async begin(meta: SavedMatchMeta, inputs: Uint8Array[], replacing?: SavedMatch): Promise<void> {
    if (replacing && !this.currentIs(replacing)) {
      throw new SavedMatchReplaced()
    }
    this.saved = { ...meta, inputs: [...inputs] }
  }

  async claimCrossBuild(saved: SavedMatch): Promise<boolean> {
    if (this.trial === saved.attemptId || !this.currentIs(saved)) {
      return false
    }
    this.trial = saved.attemptId
    return true
  }

  private currentIs(saved: SavedMatch): boolean {
    return (
      sameSave(this.saved ?? undefined, saved) && this.saved?.inputs.length === saved.inputs.length
    )
  }

  async append(attemptId: string, index: number, bytes: Uint8Array): Promise<void> {
    const saved = this.own(attemptId)
    if (index === saved.inputs.length) {
      saved.inputs.push(bytes)
    }
  }

  async update(meta: SavedMatchMeta): Promise<void> {
    this.saved = { ...meta, inputs: this.own(meta.attemptId).inputs }
  }

  async remove(attemptId?: string): Promise<void> {
    if (!attemptId || this.saved?.attemptId === attemptId) {
      this.saved = null
      this.trial = undefined
    }
  }
}

export const savedMatches: SavedMatchStorage = new IndexedDbSavedMatches()
