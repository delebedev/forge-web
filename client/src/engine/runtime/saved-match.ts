import type { GREToClientMessage } from '@engine/generated/gre'
import { withoutPastedName } from '@shared/cards/pasted-deck-id'
import { done, request, untilAborted } from './saved-match-idb'
import type { SavedCopy } from './match-copies'
import type { GreStartConfig } from './start'
import type { FrameCheck } from '@engine/worker/frame-chain'

/**
 * The browser match this browser was last playing, kept in IndexedDB as it is played so a reload,
 * a discarded tab or a closed and reopened window can resume it. The engine is deterministic
 * from the seed and decks, so the player's inputs rebuild the match; the checkpoint lets the
 * resume check that the rebuilt board is the one the player left.
 */

/** How long a saved match can still be resumed. */
export const SAVED_MATCH_TTL_MS = 4 * 24 * 60 * 60 * 1000

/** The request the player last answered, and the board they answered it on. */
export type SavedCheckpoint = {
  /** Inputs sent before the answer; the answer and any later inputs are the tail. */
  inputCount: number
  request: GREToClientMessage
  /** The highest game state id the player had seen. */
  stateId: number
  /** The board as the page that saved it projected it: all a replay on another engine can compare. */
  fingerprint: string
  /** What the engine had sent, for a replay on the same engine; absent in older saves. */
  check?: FrameCheck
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
  /** The automatic retry after an engine crash ran since the player's last answer. */
  crashRetried?: true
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
  /** Replaces whatever was saved with a new match on keys older pages ignore. */
  begin(meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void>
  /** Atomically replaces this exact save and its writer, optionally moving the last copy with it. */
  promote(
    original: SavedMatch,
    destination: SavedMatch,
    signal: AbortSignal,
    keepCopy?: boolean,
  ): Promise<void>
  /** Claims the only trial for this saved attempt without modifying the save. */
  claimCrossBuild(saved: SavedMatch, signal: AbortSignal): Promise<boolean>
  crossBuildSpent(attemptId: string): Promise<boolean>
  /** Throws `SavedMatchReplaced` when the saved match is no longer `attemptId`'s; so does `update`. */
  append(attemptId: string, index: number, bytes: Uint8Array): Promise<void>
  update(meta: SavedMatchMeta): Promise<void>
  /**
   * Keeps one engine copy beside the match, in place of its last; null drops it. Fenced as `update`
   * is. An aborted one leaves the last copy in place.
   */
  saveCopy(attemptId: string, copy: SavedCopy | null, signal?: AbortSignal): Promise<void>
  loadCopy(attemptId: string): Promise<SavedCopy | null>
  /** This save lacks a move from here on. Works in a full browser: it only deletes. */
  markShort(attemptId: string): Promise<void>
  isShort(attemptId: string): Promise<boolean>
  /** Removes only the save that belongs to this attempt. */
  remove(attemptId: string): Promise<void>
}

const DB_NAME = 'forge-saved-match'
const META = 'meta'
const INPUTS = 'inputs'
const CURRENT = 'current'
const CROSS_BUILD = 'cross-build'
const PROMOTED = 'promoted'

/** Old pages write `current` and clear `inputs`, but never clear `meta`. */
const retiredKey = (matchId: string) => ['retired', matchId]
// `save: null` is the earlier singleton tombstone; carry it forward on the next write.
// `whole`: this save has a record at `wholeKey` for as long as it lacks no move.
type Promotion = { matchId: string; save: SavedMatchMeta | null; whole?: true }
type Slot = { save: SavedMatchMeta; protected: boolean }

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

const copyKey = (attemptId: string) => ['copy', attemptId]
const wholeKey = (attemptId: string) => ['whole', attemptId]
/** Of any match: a page of an earlier release leaves the copy of the save it replaces. */
const everyCopy = () => IDBKeyRange.bound(['copy'], ['copy', []])

function inputRange(attemptId: string): IDBKeyRange {
  return IDBKeyRange.bound([attemptId, 0], [attemptId, Infinity])
}

/** New saves use reserved keys in `meta`; legacy rows can still be read and retired. */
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
      const db = signal ? await untilAborted(opening, signal) : await opening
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

  hasSave(): Promise<boolean> {
    return this.transact('readonly', async (tx) => !!(await this.current(tx)))
  }

  load(): Promise<SavedMatch | null> {
    return this.transact('readonly', async (tx) => {
      const current = await this.current(tx)
      if (!current) {
        return null
      }
      const stored = await this.readInputs(tx, current)
      // Inputs are written in order, so a lost write can only shorten the tail.
      return { ...normalizeMeta(current.save), inputs: stored }
    })
  }

  begin(meta: SavedMatchMeta, inputs: Uint8Array[]): Promise<void> {
    return this.transact('readwrite', async (tx) => {
      const promoted = await this.promotion(tx)
      const matchId = meta.config.matchId
      if (
        (promoted?.matchId === matchId && promoted.save?.attemptId !== meta.attemptId) ||
        (await this.retired(tx, matchId))
      ) {
        throw new SavedMatchReplaced(promoted?.save?.attemptId)
      }
      if (promoted?.matchId !== matchId) {
        await this.retireLegacy(tx)
        this.retirePromotion(tx, promoted)
        tx.objectStore(META).delete(CROSS_BUILD)
      }
      await this.writeSave(tx, meta, inputs)
    })
  }

  promote(
    original: SavedMatch,
    destination: SavedMatch,
    signal: AbortSignal,
    keepCopy = false,
  ): Promise<void> {
    const { inputs, ...meta } = destination
    return this.transact(
      'readwrite',
      async (tx) => {
        if (original.attemptId === meta.attemptId || !(await this.currentIs(tx, original))) {
          throw new SavedMatchReplaced()
        }
        const promoted = await this.promotion(tx)
        const store = tx.objectStore(META)
        const sameGame = original.config.matchId === meta.config.matchId
        const sameEngine = original.config.engineBuild === meta.config.engineBuild
        const copy: SavedCopy | undefined =
          keepCopy && sameGame && sameEngine
            ? await request(store.get(copyKey(original.attemptId)))
            : undefined
        const spent = (await request(store.get(CROSS_BUILD))) === original.attemptId
        await this.retireLegacy(tx, sameGame ? original.config.matchId : undefined)
        signal.throwIfAborted()
        // A same-match rebuild keeps the protected slot, rotating only its writer.
        if (promoted?.save && sameGame) {
          this.deleteInputs(store, promoted.save.attemptId)
        } else {
          this.retirePromotion(tx, promoted)
        }
        if (spent && sameEngine) {
          store.put(meta.attemptId, CROSS_BUILD)
        } else {
          store.delete(CROSS_BUILD)
        }
        await this.writeSave(tx, meta, inputs, copy)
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

  crossBuildSpent(attemptId: string): Promise<boolean> {
    return this.transact(
      'readonly',
      async (tx) => (await request(tx.objectStore(META).get(CROSS_BUILD))) === attemptId,
    )
  }

  private putMeta(tx: IDBTransaction, save: SavedMatchMeta): void {
    tx.objectStore(META).put(
      { matchId: save.config.matchId, save, whole: true } satisfies Promotion,
      PROMOTED,
    )
  }

  private async promotion(tx: IDBTransaction): Promise<Promotion | undefined> {
    return (await request(tx.objectStore(META).get(PROMOTED))) as Promotion | undefined
  }

  private async current(tx: IDBTransaction): Promise<Slot | null> {
    const promoted = await this.promotion(tx)
    if (promoted?.save) {
      return { save: promoted.save, protected: true }
    }
    const legacy = (await request(tx.objectStore(META).get(CURRENT))) as SavedMatchMeta | undefined
    return legacy &&
      legacy.config.matchId !== promoted?.matchId &&
      !(await this.retired(tx, legacy.config.matchId))
      ? { save: legacy, protected: false }
      : null
  }

  private async retired(tx: IDBTransaction, matchId: string): Promise<boolean> {
    return (await request(tx.objectStore(META).get(retiredKey(matchId)))) === true
  }

  private retirePromotion(tx: IDBTransaction, promoted?: Promotion): void {
    if (!promoted) {
      return
    }
    const store = tx.objectStore(META)
    if (promoted.save) {
      this.deleteInputs(store, promoted.save.attemptId)
    }
    // Keep this match fenced even after another match is promoted.
    store.put(true, retiredKey(promoted.matchId))
    store.delete(PROMOTED)
  }

  private deleteInputs(store: IDBObjectStore, attemptId: string): void {
    store.delete(inputRange(attemptId))
    store.delete(wholeKey(attemptId))
  }

  private async retireLegacy(tx: IDBTransaction, continuing?: string): Promise<void> {
    const meta = tx.objectStore(META)
    const legacy = (await request(meta.get(CURRENT))) as SavedMatchMeta | undefined
    if (legacy && legacy.config.matchId !== continuing) {
      meta.put(true, retiredKey(legacy.config.matchId))
    }
    meta.delete(CURRENT)
    tx.objectStore(INPUTS).clear()
  }

  private writeSave(
    tx: IDBTransaction,
    save: SavedMatchMeta,
    inputs: Uint8Array[],
    copy?: SavedCopy,
  ): Promise<void> {
    const store = tx.objectStore(META)
    this.putMeta(tx, save)
    store.delete(everyCopy())
    if (copy) {
      store.put(copy, copyKey(save.attemptId))
    }
    this.deleteInputs(store, save.attemptId)
    store.put(true, wholeKey(save.attemptId))
    inputs.forEach((bytes, index) => store.put(bytes, [save.attemptId, index]))
    return done(tx)
  }

  private async readInputs(tx: IDBTransaction, slot: Slot): Promise<Uint8Array[]> {
    const store = tx.objectStore(slot.protected ? META : INPUTS)
    return (await request(store.getAll(inputRange(slot.save.attemptId)))) as Uint8Array[]
  }

  private async currentIs(tx: IDBTransaction, saved: SavedMatch): Promise<boolean> {
    const current = await this.current(tx)
    const { inputs, ...expected } = saved
    return (
      !!current &&
      sameMeta(current.save, expected) &&
      sameInputs(await this.readInputs(tx, current), inputs)
    )
  }

  append(attemptId: string, index: number, bytes: Uint8Array): Promise<void> {
    return this.writeOwn(attemptId, (tx) => tx.objectStore(META).put(bytes, [attemptId, index]))
  }

  update(meta: SavedMatchMeta): Promise<void> {
    return this.writeOwn(meta.attemptId, (tx) => this.putMeta(tx, meta))
  }

  saveCopy(attemptId: string, copy: SavedCopy | null, signal?: AbortSignal): Promise<void> {
    return this.writeOwn(
      attemptId,
      (tx) => {
        const store = tx.objectStore(META)
        if (copy) {
          store.put(copy, copyKey(attemptId))
        } else {
          store.delete(copyKey(attemptId))
        }
      },
      signal,
    )
  }

  loadCopy(attemptId: string): Promise<SavedCopy | null> {
    return this.transact(
      'readonly',
      async (tx) =>
        ((await request(tx.objectStore(META).get(copyKey(attemptId)))) as SavedCopy | undefined) ??
        null,
    )
  }

  markShort(attemptId: string): Promise<void> {
    return this.writeOwn(attemptId, (tx) => tx.objectStore(META).delete(wholeKey(attemptId)))
  }

  isShort(attemptId: string): Promise<boolean> {
    return this.transact('readonly', async (tx) => {
      const promoted = await this.promotion(tx)
      return (
        promoted?.save?.attemptId === attemptId &&
        promoted.whole === true &&
        (await request(tx.objectStore(META).get(wholeKey(attemptId)))) === undefined
      )
    })
  }

  /** Writes in the transaction that checks the saved match is still `attemptId`'s. */
  private writeOwn(
    attemptId: string,
    run: (tx: IDBTransaction) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.transact(
      'readwrite',
      async (tx) => {
        const current = await this.current(tx)
        if (!current?.protected || current.save.attemptId !== attemptId) {
          throw new SavedMatchReplaced(current?.save.attemptId)
        }
        run(tx)
        await done(tx)
      },
      signal,
    )
  }

  remove(attemptId: string): Promise<void> {
    return this.transact('readwrite', async (tx) => {
      const meta = tx.objectStore(META)
      const promoted = await this.promotion(tx)
      const current = (await request(meta.get(CURRENT))) as SavedMatchMeta | undefined
      meta.delete(copyKey(attemptId))
      const removesPromotion = promoted?.save?.attemptId === attemptId
      if (removesPromotion) {
        this.retirePromotion(tx, promoted)
      }
      if (
        current?.attemptId === attemptId ||
        (removesPromotion && current?.config.matchId === promoted?.matchId)
      ) {
        if (current) {
          meta.put(true, retiredKey(current.config.matchId))
        }
        meta.delete(CURRENT)
        tx.objectStore(INPUTS).clear()
      }
      if (
        (removesPromotion || current?.attemptId === attemptId) &&
        (await request(meta.get(CROSS_BUILD))) === attemptId
      ) {
        meta.delete(CROSS_BUILD)
      }
      await done(tx)
    })
  }
}

/** In-memory storage for tests. */
export class MemorySavedMatches implements SavedMatchStorage {
  saved: SavedMatch | null = null
  copy: SavedCopy | null = null
  /** The attempt whose save lacks a move. */
  private short = ''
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
    this.copy = null
  }

  async promote(
    original: SavedMatch,
    destination: SavedMatch,
    signal: AbortSignal,
    keepCopy = false,
  ): Promise<void> {
    signal.throwIfAborted()
    if (original.attemptId === destination.attemptId || !this.currentIs(original)) {
      throw new SavedMatchReplaced()
    }
    this.trial =
      this.trial === original.attemptId &&
      original.config.engineBuild === destination.config.engineBuild
        ? destination.attemptId
        : undefined
    this.saved = structuredClone(destination)
    if (
      !keepCopy ||
      original.config.matchId !== destination.config.matchId ||
      original.config.engineBuild !== destination.config.engineBuild
    ) {
      this.copy = null
    }
  }

  async claimCrossBuild(saved: SavedMatch, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted()
    if (this.trial === saved.attemptId || !this.currentIs(saved)) {
      return false
    }
    this.trial = saved.attemptId
    return true
  }

  async crossBuildSpent(attemptId: string): Promise<boolean> {
    return this.trial === attemptId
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

  async saveCopy(attemptId: string, copy: SavedCopy | null): Promise<void> {
    this.own(attemptId)
    this.copy = copy
  }

  async loadCopy(attemptId: string): Promise<SavedCopy | null> {
    return this.saved?.attemptId === attemptId ? this.copy : null
  }

  async markShort(attemptId: string): Promise<void> {
    this.short = this.own(attemptId).attemptId
  }

  async isShort(attemptId: string): Promise<boolean> {
    return this.short === attemptId
  }

  async remove(attemptId: string): Promise<void> {
    if (this.saved?.attemptId === attemptId) {
      this.saved = null
      this.copy = null
      this.trial = undefined
    }
  }
}

export const savedMatches = new IndexedDbSavedMatches()
