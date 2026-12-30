import { DeckViewSchema, MAX_DECKS } from '@contract/wire-schemas'
import { readJson } from '@shared/api/decoding'
import type { DeckSummary } from '@shared/api/contracts'
import { apiFetch } from '@shared/api/client'
import { loadCardIndex, loadedCardIndex, type CardIndex } from '@shared/cards/card-index'
import { authStore } from '@shared/auth/auth'
import { BROWSER_DECKS_KEY, PRINTED_DECKS_KEY, BrowserDecks, isBrowserDeck } from './browser-decks'
import { readDecks, saveToAccount } from './account-decks'
import { moveDeck, oneTab } from './deck-move'
import { DeckSession, type DeckKeeper } from './deck-session'
import {
  cardMetadata,
  deckSummary,
  savedDeck,
  type DeckContent,
  type DeckView,
  type SavedDeck,
  type LibraryCard,
} from './deck-value'

export interface DecksSnapshot {
  accountId: string | null
  decks: DeckSummary[]
  loading: boolean
  /** The list is the account's own, not one still to come. */
  loaded: boolean
  loadingDetail: boolean
  mutating: boolean
  error: string | null
  searchQuery: string
  colorFilter: Set<string>
  /** How many decks of this browser just moved to the account, until the player is told. */
  moved: number
}

/** Owns account-scoped reads and the deck list. An open `DeckSession` owns its changes. */
export class DecksStore {
  private state: DecksSnapshot
  private generation = 0
  private selectionVersion = 0
  private selectedId: string | null = null
  private listVersion = 0
  private subscribers = new Set<() => void>()
  /** Every deck opened here that has changes to save, also after its screen closed. */
  private sessions = new Set<DeckSession>()
  private accountDecks: DeckSummary[] = []
  private browserList: DeckSummary[] = []
  private fetching: Promise<void> = Promise.resolve()
  /** The browser deck on its way to the account. */
  private moving: { id: string; done: Promise<unknown> } | null = null
  private deleting: string | null = null

  private account: Pick<typeof authStore, 'snapshot' | 'subscribe'>
  private request: typeof apiFetch
  private cards: () => Promise<CardIndex>
  private browser: BrowserDecks
  private alone: typeof oneTab
  private catchingUp = false

  constructor(
    account: Pick<typeof authStore, 'snapshot' | 'subscribe'> = authStore,
    request: typeof apiFetch = apiFetch,
    cards: () => Promise<CardIndex> = loadCardIndex,
    browser: BrowserDecks = new BrowserDecks(),
    alone: typeof oneTab = oneTab,
  ) {
    this.account = account
    this.request = request
    this.cards = cards
    this.browser = browser
    this.alone = alone
    this.state = this.emptyState()
    account.subscribe(() => {
      if (this.accountId() !== this.state.accountId) {
        this.reset()
        void this.moveToAccount()
      }
    })
    void this.moveToAccount()
    globalThis.window?.addEventListener('storage', (event) => {
      if (event.key === BROWSER_DECKS_KEY || event.key === PRINTED_DECKS_KEY) {
        void this.otherTabSaved()
      }
    })
  }

  private accountId(): string | null {
    const auth = this.account.snapshot()
    return auth.guest ? null : (auth.player?.id ?? null)
  }

  private emptyState(): DecksSnapshot {
    return {
      accountId: this.accountId(),
      decks: [],
      loading: false,
      loaded: false,
      loadingDetail: false,
      mutating: false,
      error: null,
      searchQuery: '',
      colorFilter: new Set(),
      moved: 0,
    }
  }

  snapshot(): DecksSnapshot {
    return this.state
  }
  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener)
    return () => this.subscribers.delete(listener)
  }
  private commit(update: Partial<DecksSnapshot>): void {
    this.state = { ...this.state, ...update }
    for (const listener of this.subscribers) {
      listener()
    }
  }
  setSearchQuery(searchQuery: string): void {
    this.commit({ searchQuery })
  }
  toggleColor(color: string): void {
    const colorFilter = new Set(this.state.colorFilter)
    if (colorFilter.has(color)) {
      colorFilter.delete(color)
    } else {
      colorFilter.add(color)
    }
    this.commit({ colorFilter })
  }
  movedShown(): void {
    this.commit({ moved: 0 })
  }
  reset(): void {
    this.generation++
    this.accountDecks = []
    this.browserList = []
    for (const session of this.sessions) {
      const { id } = session.snapshot()
      // A deck of this browser, or one started without an account, is nobody else's.
      if (id === null ? this.state.accountId !== null : !isBrowserDeck(id)) {
        this.sessions.delete(session)
      }
    }
    this.selectedId = null
    this.selectionVersion++
    this.listVersion++
    this.commit(this.emptyState())
  }

  private async loadMetadata(decks: DeckView[]) {
    // Retain persisted identities when the card index is unavailable.
    return cardMetadata(decks, await this.cards().catch(() => null))
  }

  fetchDecks(refresh = false): Promise<void> {
    if ((!this.state.loaded || refresh) && !this.state.loading) {
      this.fetching = this.readLists()
    }
    return this.fetching
  }

  private async readLists(): Promise<void> {
    const accountId = this.state.accountId
    const generation = this.generation
    const version = ++this.listVersion
    const current = () => generation === this.generation && version === this.listVersion
    this.commit({ loading: true, error: null })
    try {
      await this.listBrowserDecks()
      const accountDecks = accountId
        ? await this.summaries(await readDecks(this.request, accountId))
        : []
      if (current()) {
        this.accountDecks = accountDecks
        this.commit({ decks: this.allDecks(), loaded: true })
      }
    } catch (error) {
      if (current()) {
        this.commit({
          error: error instanceof Error ? error.message : 'Network error loading decks',
        })
      }
    } finally {
      if (current()) {
        this.commit({ loading: false })
      }
    }
  }

  private async summaries(raw: DeckView[]): Promise<DeckSummary[]> {
    const metadata = raw.length ? await this.loadMetadata(raw) : new Map<string, LibraryCard>()
    return raw.map((deck) => deckSummary(savedDeck(deck, metadata)))
  }

  /** The account's decks, then the ones this browser keeps. */
  private allDecks(): DeckSummary[] {
    return [...this.accountDecks, ...this.browserList]
  }

  private async listBrowserDecks(): Promise<void> {
    const generation = this.generation
    const list = await this.summaries(this.browser.list())
    if (generation === this.generation) {
      this.browserList = list
      this.commit({ decks: this.allDecks() })
    }
  }

  /** Another tab changed the decks of this browser, or moved them to the account. */
  async otherTabSaved(): Promise<void> {
    this.followMoves()
    if (!this.browserList.some(({ id }) => this.currentId(id) !== id)) {
      return this.state.loaded ? this.listBrowserDecks() : undefined
    }
    if (this.catchingUp) {
      return
    }
    this.catchingUp = true
    // Its turn ends when the account has all of them.
    await this.alone(async () => {
      this.catchingUp = false
      await this.fetching
      await this.fetchDecks(true)
    })
  }

  /** Tells open decks that they are in the account now. */
  private followMoves(): void {
    for (const session of this.sessions) {
      const { id } = session.snapshot()
      const now = id && this.currentId(id)
      if (now !== id) {
        session.moved(now!, this.keeper(now))
      }
    }
  }

  /** Shows a deck just kept in the lists that hold it. */
  private async listed(raw: DeckView): Promise<void> {
    if (isBrowserDeck(raw.id)) {
      return this.listBrowserDecks()
    }
    const generation = this.generation
    this.listVersion++
    const [summary] = await this.summaries([raw])
    if (generation !== this.generation) {
      return
    }
    const at = this.accountDecks.findIndex(({ id }) => id === raw.id)
    this.accountDecks = [...this.accountDecks]
    this.accountDecks.splice(Math.max(at, 0), at < 0 ? 0 : 1, summary!)
    this.commit({ decks: this.allDecks(), loading: false })
    if (!this.state.loaded) {
      await this.fetchDecks(true)
    }
  }

  /** The id a deck has now: one that moved to the account is still known by its old id. */
  currentId(id: string): string {
    const { accountId } = this.state
    return (accountId && isBrowserDeck(id) && this.browser.movedTo(id, accountId)) || id
  }

  /** A remembered deck under the id it has now. */
  current<T extends { id: string }>(deck: T): T {
    const id = this.currentId(deck.id)
    return id === deck.id ? deck : { ...deck, id }
  }

  /**
   * Moves the decks of this browser to the account. One that cannot move, for whatever reason,
   * stays and is tried again on the next page load.
   */
  private async moveToAccount(): Promise<void> {
    this.followMoves()
    const playerId = this.state.accountId
    if (!playerId || !this.browser.list().length) {
      return
    }
    const generation = this.generation
    const here = () => generation === this.generation
    let moved = 0
    try {
      await this.alone(async () => {
        if (here()) {
          await this.fetchDecks()
        }
        for (const { id } of this.browser.list()) {
          // Without the account's list the server is out of reach.
          if (!here() || !this.state.loaded) {
            return
          }
          if (id === this.deleting) {
            continue
          }
          const done = moveDeck(this.browser, id, playerId, {
            here,
            hasRoom: (deckId) =>
              this.accountDecks.length < MAX_DECKS ||
              this.accountDecks.some((deck) => deck.id === deckId),
            send: (...deck) => this.writeToAccount(playerId, ...deck, true),
          })
          this.moving = { id, done: done.catch(() => {}) }
          const saved = await done
          if (saved) {
            moved++
            await this.arrived(id, saved, here)
          }
        }
      })
    } catch {
      // Offline, signed out or a server that does not know moves: every other deck would fail too.
    } finally {
      if (here()) {
        this.moving = null
        if (moved) {
          this.commit({ moved })
        }
      }
    }
  }

  /** Shows a deck that moved in the account's list, and tells its open screen. */
  private async arrived(id: string, saved: DeckView, here: () => boolean): Promise<void> {
    this.followMoves()
    const [summary] = await this.summaries([saved])
    if (here()) {
      this.listVersion++
      this.accountDecks = [...this.accountDecks.filter((deck) => deck.id !== saved.id), summary!]
      this.browserList = this.browserList.filter((deck) => deck.id !== id)
      this.commit({ decks: this.allDecks(), loading: false })
    } else {
      // The list read since may still hold it.
      await this.listBrowserDecks()
    }
  }

  /** Where new decks are kept, and a deck that is there already. */
  private keeper(id: string | null): DeckKeeper {
    let accountId = isBrowserDeck(id) ? null : this.state.accountId
    return {
      write: async (id, deck, replaces) => {
        // Another tab may have moved the deck, or the player signed in before its first save.
        const now = id && this.currentId(id)
        if (now !== id || !id) {
          accountId ??= this.state.accountId
        }
        const result = await (accountId
          ? this.writeToAccount(accountId, now, deck, replaces)
          : this.browser.write(id, deck, replaces))
        // A save that lands after another account signed in is not that account's deck.
        if ('saved' in result && (!accountId || accountId === this.state.accountId)) {
          void this.listed(result.saved)
        }
        return result
      },
    }
  }

  private async writeToAccount(
    playerId: string,
    ...[id, deck, replaces, create]: [...Parameters<DeckKeeper['write']>, create?: boolean]
  ): ReturnType<DeckKeeper['write']> {
    if (this.state.accountId !== playerId) {
      throw new Error('You are signed out. Sign in to save this deck.')
    }
    return saveToAccount(this.request, playerId, id, deck, replaces, create)
  }

  private session(deck: DeckContent, stored: DeckView | null): DeckSession {
    const session = new DeckSession(
      this.keeper(stored?.id ?? null),
      (newer) => savedDeck(newer, cardMetadata([newer], loadedCardIndex())),
      deck,
      stored,
    )
    // One with nothing left to save can be read again.
    for (const other of this.sessions) {
      if (!other.pending) {
        this.sessions.delete(other)
      }
    }
    this.sessions.add(session)
    return session
  }

  /** Opens a kept deck to look at and to change. One left with changes to save goes on. */
  async open(id: string): Promise<DeckSession> {
    this.followMoves()
    id = this.currentId(id)
    for (const session of this.sessions) {
      if (session.pending && session.snapshot().id === id) {
        return session
      }
    }
    const raw = isBrowserDeck(id) ? this.browser.find(id) : await this.readDeck(id)
    if (!raw) {
      throw new Error('This deck is no longer in this browser.')
    }
    const deck = savedDeck(raw, await this.loadMetadata([raw]))
    return this.session(deck, this.current(raw))
  }

  /** Starts a deck. It is kept from its first change on, or at once when it has cards. */
  create(deck: DeckContent): DeckSession {
    const session = this.session(deck, null)
    if (deck.cards.length || deck.commandZone.length) {
      session.change((now) => ({ ...now }))
      void session.flush()
    }
    return session
  }

  /** Deletes an open deck, and gives what it held to make it again. Null when it is still there. */
  async remove(session: DeckSession): Promise<DeckContent | null> {
    // A save on its way would bring the deck back.
    await session.flush()
    const { id, deck } = session.snapshot()
    if (id && !(await this.deleteDeck(id))) {
      return null
    }
    session.discard()
    this.sessions.delete(session)
    return deck
  }

  /** A deck whose last changes were not saved when its screen closed. */
  unsaved(): DeckSession | null {
    return (
      [...this.sessions].find(({ snapshot }) => ['failed', 'newer'].includes(snapshot().save)) ??
      null
    )
  }

  /** True while a change to a deck, or its deletion, is not kept yet. */
  get pending(): boolean {
    return this.state.mutating || [...this.sessions].some((session) => session.pending)
  }

  private async readDeck(id: string): Promise<DeckView> {
    const kept = isBrowserDeck(id) && this.browser.find(id)
    if (kept) {
      return kept
    }
    const response = await this.request(`/api/decks/${encodeURIComponent(id)}`)
    if (!response.ok) {
      throw new Error('Could not load this deck.')
    }
    return readJson(response, DeckViewSchema)
  }

  async fetchDeckDetail(id: string): Promise<SavedDeck | null> {
    if (!this.state.accountId && !isBrowserDeck(id)) {
      return null
    }
    id = this.currentId(id)
    const generation = this.generation
    const version = ++this.selectionVersion
    this.selectedId = id
    const current = () => generation === this.generation && version === this.selectionVersion
    this.commit({ loadingDetail: true, error: null })
    try {
      const raw = await this.readDeck(id)
      const deck = savedDeck(raw, await this.loadMetadata([raw]))
      if (!current()) {
        return null
      }
      return deck
    } catch (error) {
      if (current()) {
        this.commit({
          error: error instanceof Error ? error.message : 'Network error loading deck',
        })
      }
      return null
    } finally {
      if (current()) {
        this.commit({ loadingDetail: false })
      }
    }
  }

  async deleteDeck(id: string): Promise<boolean> {
    if (this.state.mutating) {
      return false
    }
    const generation = this.generation
    this.commit({ mutating: true, error: null })
    this.deleting = id
    try {
      if (this.moving?.id === id) {
        // It would come back in the account.
        await this.moving.done
      }
      id = this.currentId(id)
      const here = isBrowserDeck(id)
      const { accountId } = this.state
      const move = here && accountId ? this.browser.move(id, accountId) : null
      // The account may have this deck too, when the answer to its move was lost. One that the
      // page shows as a deck of its own stays.
      const unseen = move?.sent.length && !this.accountDecks.some((deck) => deck.id === move.deckId)
      const inAccount = here ? unseen && move.deckId : id
      if (inAccount) {
        const response = await this.request(`/api/decks/${encodeURIComponent(inAccount)}`, {
          method: 'DELETE',
        })
        if (!response.ok && !(here && response.status === 404)) {
          throw new Error('Could not delete your deck. Try again.')
        }
      }
      if (generation !== this.generation) {
        return false
      }
      if (here) {
        this.browser.delete(id)
      }
      this.listVersion++
      if (this.selectedId === id) {
        this.selectionVersion++
        this.selectedId = null
        this.commit({ loadingDetail: false })
      }
      this.accountDecks = this.accountDecks.filter((deck) => deck.id !== inAccount)
      this.browserList = this.browserList.filter((deck) => deck.id !== id)
      this.commit({ decks: this.allDecks(), loading: false })
      if (!this.state.loaded) {
        await this.fetchDecks(true)
      }
      return generation === this.generation
    } catch (error) {
      if (generation === this.generation) {
        this.commit({
          error: error instanceof Error ? error.message : 'Could not delete your deck. Try again.',
        })
      }
      return false
    } finally {
      this.deleting = null
      if (generation === this.generation) {
        this.commit({ mutating: false })
      }
    }
  }
}

export const decksStore = new DecksStore()
