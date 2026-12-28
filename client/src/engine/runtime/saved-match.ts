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
  begin(meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void>
  /** Atomically replaces this exact save, retiring its writer identity even on older pages. */
  promote(original: SavedMatch, destination: SavedMatch, signal: AbortSignal): Promise<void>
  /** Claims the only trial for this saved attempt without modifying the save. */
  claimCrossBuild(saved: SavedMatch, signal: AbortSignal): Promise<boolean>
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
export async function savedPlan(saved: SavedMatch, signal?: AbortSignal): Promise<ReplayPlan> {
  const checkpoint = saved.checkpoint
  const split = checkpoint ? Math.min(checkpoint.inputCount, saved.inputs.length) : 0
  const inputs = await replayInputs(saved.inputs, signal)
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

function normalizeMeta(meta: SavedMatchMeta): SavedMatchMeta {
  const { deckId, seat1Deck } = meta.config
  return deckId
    ? { ...meta, config: { ...meta.config, deckId: withoutPastedName(deckId, seat1Deck ?? '') } }
    : meta
}

function sameMeta(current: SavedMatchMeta, expected: SavedMatchMeta): boolean {
  return JSON.stringify(normalizeMeta(current)) === JSON.stringify(expected)
}

function sameInputs(current: Uint8Array[], expected: Uint8Array[]): boolean {
  return (
    current.length === expected.length &&
    current.every((bytes, i) => {
      const other = expected[i]!
      return bytes.length === other.length && bytes.every((byte, j) => byte === other[j])
    })
  )
}

function inputRange(attemptId: string): IDBKeyRange {
  return IDBKeyRange.bound([attemptId, 0], [attemptId, Infinity])
}

function waitForOpen(opening: Promise<IDBDatabase>, signal: AbortSignal): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    void opening.then(resolve, reject).then(() => signal.removeEventListener('abort', abort))
  })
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
    signal?: AbortSignal,
  ): Promise<T> {
    const attempt = async () => {
      signal?.throwIfAborted()
      const opening = this.open()
      const db = signal ? await waitForOpen(opening, signal) : await opening
      signal?.throwIfAborted()
      let tx: IDBTransaction | undefined
      const abort = () => {
        try {
          tx?.abort()
        } catch {
          // An already finished transaction cannot be aborted.
        }
      }
      try {
        tx = db.transaction([META, INPUTS], mode)
        signal?.addEventListener('abort', abort, { once: true })
        return await work(tx)
      } catch (error) {
        signal?.throwIfAborted()
        if (!(error instanceof SavedMatchReplaced) && this.db === opening) {
          this.db = null
          db.close()
        }
        throw error
      } finally {
        signal?.removeEventListener('abort', abort)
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
      const stored = await this.readInputs(tx, meta.attemptId)
      // Inputs are written in order, so a lost write can only shorten the tail.
      return { ...normalizeMeta(meta), inputs: stored }
    })
  }

  begin(meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void> {
    return this.transact('readwrite', (tx) => this.writeSave(tx, meta, inputs))
  }

  promote(original: SavedMatch, destination: SavedMatch, signal: AbortSignal): Promise<void> {
    const { inputs, ...meta } = destination
    return this.transact(
      'readwrite',
      async (tx) => {
        if (original.attemptId === meta.attemptId || !(await this.currentIs(tx, original))) {
          throw new SavedMatchReplaced()
        }
        signal.throwIfAborted()
        await this.writeSave(tx, meta, inputs)
      },
      signal,
    )
  }

  claimCrossBuild(saved: SavedMatch, signal: AbortSignal): Promise<boolean> {
    return this.transact(
      'readwrite',
      async (tx) => {
        const meta = tx.objectStore(META)
        if (
          !(await this.currentIs(tx, saved)) ||
          (await request(meta.get(CROSS_BUILD))) === saved.attemptId
        ) {
          signal.throwIfAborted()
          return false
        }
        signal.throwIfAborted()
        meta.put(saved.attemptId, CROSS_BUILD)
        await done(tx)
        return true
      },
      signal,
    )
  }

  private writeSave(tx: IDBTransaction, meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void> {
    const inputStore = tx.objectStore(INPUTS)
    tx.objectStore(META).put(meta, CURRENT)
    inputStore.clear()
    inputs.forEach((bytes, index) => inputStore.put(bytes, [meta.attemptId, index]))
    return done(tx)
  }

  private async readInputs(tx: IDBTransaction, attemptId: string): Promise<Uint8Array[]> {
    return (await request(tx.objectStore(INPUTS).getAll(inputRange(attemptId)))) as Uint8Array[]
  }

  private async currentIs(tx: IDBTransaction, saved: SavedMatch): Promise<boolean> {
    const current = (await request(tx.objectStore(META).get(CURRENT))) as SavedMatchMeta | undefined
    const { inputs, ...expected } = saved
    return (
      !!current &&
      sameMeta(current, expected) &&
      sameInputs(await this.readInputs(tx, saved.attemptId), inputs)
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

  async begin(meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void> {
    this.saved = { ...meta, inputs: [...inputs] }
  }

  async promote(original: SavedMatch, destination: SavedMatch, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (original.attemptId === destination.attemptId || !this.currentIs(original)) {
      throw new SavedMatchReplaced()
    }
    this.saved = structuredClone(destination)
  }

  async claimCrossBuild(saved: SavedMatch, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted()
    if (this.trial === saved.attemptId || !this.currentIs(saved)) {
      return false
    }
    this.trial = saved.attemptId
    return true
  }

  private currentIs(saved: SavedMatch): boolean {
    if (!this.saved) {
      return false
    }
    const { inputs, ...current } = this.saved
    const { inputs: expectedInputs, ...expected } = saved
    return sameMeta(current, expected) && sameInputs(inputs, expectedInputs)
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
