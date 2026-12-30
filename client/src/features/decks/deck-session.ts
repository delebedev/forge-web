/**
 * One open deck and its saving. Changes save as they are made: quick ones go together, and the
 * last one goes out when the player leaves. A save never replaces a deck that another tab changed
 * since this one last saw it.
 */
import type { DeckContent, DeckView, LibraryCard } from './deck-value'

const SAVE_AFTER_MS = 500

export type StoredDeck = Omit<DeckView, 'id' | 'playerId'>

/** Where a deck is kept: the account or this browser. */
export interface DeckKeeper {
  /**
   * Keeps the deck, new when [id] is null. A deck that no longer is [replaces] comes back as
   * `newer`. With a `problem` it is kept only as long as the page.
   */
  write(
    id: string | null,
    deck: StoredDeck,
    replaces: StoredDeck | null,
  ): Promise<{ saved: DeckView; problem?: string } | { newer: DeckView }>
}

export interface DeckSessionState {
  /** Null until the first save of a new deck. */
  id: string | null
  deck: DeckContent
  save: 'saved' | 'unsaved' | 'failed' | 'newer'
  /** Why the last save failed. */
  error: string | null
}

const rows = (cards: LibraryCard[]) =>
  cards.map(({ name, quantity, printing }) => ({
    cardName: name,
    quantity,
    ...(printing && { printing }),
  }))

export function storedDeck(deck: DeckContent): StoredDeck {
  return {
    name: deck.name,
    format: deck.format,
    mainDeck: rows(deck.cards),
    sideboard: rows(deck.sideboard),
    commandZone: rows(deck.commandZone),
    ...(deck.companions && { companions: rows(deck.companions) }),
  }
}

export class DeckSession {
  /** Tells one opened deck from the next, also before either has an id. */
  readonly key = crypto.randomUUID()
  private state: DeckSessionState
  /** The deck as it was last seen where it is kept. */
  private base: StoredDeck | null
  private newer: DeckView | null = null
  private changed = false
  private writing: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private listeners = new Set<() => void>()
  private keeper: DeckKeeper
  private readonly content: (deck: DeckView) => DeckContent

  constructor(
    keeper: DeckKeeper,
    content: (deck: DeckView) => DeckContent,
    deck: DeckContent,
    stored: DeckView | null,
  ) {
    this.keeper = keeper
    this.content = content
    this.base = stored
    this.state = { id: stored?.id ?? null, deck, save: 'saved', error: null }
  }

  snapshot = (): DeckSessionState => this.state
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private set(patch: Partial<DeckSessionState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) {
      listener()
    }
  }

  /** True while a change is not kept anywhere but here. */
  get pending(): boolean {
    return this.changed || this.writing !== null
  }

  change(update: (deck: DeckContent) => DeckContent): void {
    const deck = update(this.state.deck)
    if (deck === this.state.deck) {
      return
    }
    this.changed = true
    this.set({ deck, save: this.newer ? 'newer' : 'unsaved' })
    clearTimeout(this.timer)
    if (!this.newer) {
      this.timer = setTimeout(() => void this.flush(), SAVE_AFTER_MS)
    }
  }

  /** Saves what is not saved yet, without waiting for more changes. */
  flush = (): Promise<void> => {
    clearTimeout(this.timer)
    if (!this.writing && this.changed && !this.newer) {
      this.writing = this.write().finally(() => {
        this.writing = null
      })
    }
    return this.writing ?? Promise.resolve()
  }

  private async write(): Promise<void> {
    while (this.changed && !this.newer) {
      this.changed = false
      const { keeper } = this
      try {
        const result = await keeper.write(this.state.id, storedDeck(this.state.deck), this.base)
        if ('newer' in result) {
          this.changed = true
          this.newer = result.newer
          this.set({ save: 'newer', error: null })
        } else {
          const { saved, problem = null } = result
          this.base = saved
          this.changed ||= problem !== null
          this.set({
            id: keeper === this.keeper ? saved.id : this.state.id,
            save: problem ? 'failed' : this.changed ? 'unsaved' : 'saved',
            error: problem,
          })
          if (problem) {
            return
          }
        }
      } catch (error) {
        this.changed = true
        this.set({
          save: 'failed',
          error: error instanceof Error ? error.message : 'Could not save your deck.',
        })
        return
      }
    }
  }

  /** The deck is kept elsewhere from now on, under another id. */
  moved(id: string, keeper: DeckKeeper): void {
    this.keeper = keeper
    this.set({ id })
  }

  /** The deck is being deleted, so nothing of it is saved any more. */
  discard(): void {
    clearTimeout(this.timer)
    this.changed = false
  }

  /** The page is going away, so a save on its way cannot be waited for. */
  leavePage = (): void => {
    if (this.writing && this.changed && this.state.id && !this.newer) {
      // The save on its way may arrive after this one, and is then refused as an older deck.
      this.keeper.write(this.state.id, storedDeck(this.state.deck), null).catch(() => {})
    } else {
      void this.flush()
    }
  }

  /** Another tab changed the deck: keeps this one over it. */
  keepThis(): Promise<void> {
    this.base = this.newer
    this.newer = null
    return this.flush()
  }

  /** Another tab changed the deck: takes that one and drops the changes made here. */
  takeNewer(): void {
    if (this.newer) {
      const { newer } = this
      this.base = newer
      this.newer = null
      this.changed = false
      this.set({ deck: this.content(newer), save: 'saved', error: null })
    }
  }
}
