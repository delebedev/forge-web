import { DeckViewSchema } from '@contract/wire-schemas'
import { readJson } from '@shared/api/decoding'
import type { DeckSummary } from '@shared/api/contracts'
import { ParseDecklistErrorResponseSchema } from '@shared/api/contracts'
import { apiFetch } from '@shared/api/client'
import { loadCardIndex, loadedCardIndex, type CardIndex } from '@shared/cards/card-index'
import { authStore } from '@shared/auth/auth'
import { BROWSER_DECKS_KEY, BrowserDecks, isBrowserDeck } from './browser-decks'
import { DeckSession, type DeckKeeper } from './deck-session'
import {
  cardMetadata,
  deckSummary,
  savedDeck,
  type DeckContent,
  type DeckDraft,
  type DeckView,
  type SavedDeck,
  type LibraryCard,
} from './deck-value'

export interface DecksSnapshot {
  accountId: string | null
  decks: DeckSummary[]
  selectedDeck: SavedDeck | null
  loading: boolean
  /** The list is the account's own, not one still to come. */
  loaded: boolean
  loadingDetail: boolean
  mutating: boolean
  error: string | null
  searchQuery: string
  colorFilter: Set<string>
}

/** Owns account-scoped reads and committed library values. Editors own unsaved drafts. */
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

  private account: Pick<typeof authStore, 'snapshot' | 'subscribe'>
  private request: typeof apiFetch
  private cards: () => Promise<CardIndex>
  private browser: BrowserDecks

  constructor(
    account: Pick<typeof authStore, 'snapshot' | 'subscribe'> = authStore,
    request: typeof apiFetch = apiFetch,
    cards: () => Promise<CardIndex> = loadCardIndex,
    browser: BrowserDecks = new BrowserDecks(),
  ) {
    this.account = account
    this.request = request
    this.cards = cards
    this.browser = browser
    this.state = this.emptyState()
    account.subscribe(() => {
      if (this.accountId() !== this.state.accountId) {
        this.reset()
      }
    })
    globalThis.window?.addEventListener('storage', (event) => {
      if (event.key === BROWSER_DECKS_KEY && this.state.loaded) {
        void this.listBrowserDecks()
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
      selectedDeck: null,
      loading: false,
      loaded: false,
      loadingDetail: false,
      mutating: false,
      error: null,
      searchQuery: '',
      colorFilter: new Set(),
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
  /** Closes the open saved deck and retires a pending one; the list keeps its filters. */
  closeDeck(): void {
    this.selectionVersion++
    this.selectedId = null
    this.commit({ selectedDeck: null, loadingDetail: false, error: null })
  }
  reset(): void {
    this.generation++
    this.accountDecks = []
    this.browserList = []
    this.sessions.clear()
    this.selectedId = null
    this.selectionVersion++
    this.listVersion++
    this.commit(this.emptyState())
  }

  private async loadMetadata(decks: DeckView[]): Promise<ReadonlyMap<string, LibraryCard>> {
    // Retain persisted identities when the card index is unavailable.
    return cardMetadata(decks, await this.cards().catch(() => null))
  }

  async fetchDecks(refresh = false): Promise<void> {
    const accountId = this.state.accountId
    if ((this.state.loaded && !refresh) || this.state.loading) {
      return
    }
    const generation = this.generation
    const version = ++this.listVersion
    const current = () => generation === this.generation && version === this.listVersion
    this.commit({ loading: true, error: null })
    try {
      await this.listBrowserDecks()
      const accountDecks = accountId ? await this.summaries(await this.readDecks(accountId)) : []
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

  private async readDecks(accountId: string): Promise<DeckView[]> {
    const response = await this.request(`/api/decks?playerId=${encodeURIComponent(accountId)}`)
    if (!response.ok) {
      throw new Error('Failed to load decks')
    }
    return readJson(response, DeckViewSchema.array())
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

  /** Where new decks are kept, and a deck that is there already. */
  private keeper(id: string | null): DeckKeeper {
    const { accountId } = this.state
    const keeper: DeckKeeper =
      !accountId || isBrowserDeck(id)
        ? this.browser
        : { write: (id, deck, replaces) => this.writeToAccount(accountId, id, deck, replaces) }
    return {
      write: async (...deck) => {
        const result = await keeper.write(...deck)
        if ('saved' in result) {
          void this.listed(result.saved)
        }
        return result
      },
    }
  }

  private async writeToAccount(
    playerId: string,
    ...[id, deck, replaces]: Parameters<DeckKeeper['write']>
  ): ReturnType<DeckKeeper['write']> {
    if (this.state.accountId !== playerId) {
      throw new Error('You are signed out. Sign in to save this deck.')
    }
    const response = await this.request(
      id ? `/api/decks/${encodeURIComponent(id)}` : '/api/decks',
      {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The page may close right after the last change.
        keepalive: true,
        body: JSON.stringify({ playerId, ...deck, ...(id && replaces && { replaces }) }),
      },
    )
    if (response.status === 409) {
      return { newer: await readJson(response, DeckViewSchema) }
    }
    if (response.status === 404) {
      throw new Error('This deck was deleted in another tab.')
    }
    if (!response.ok) {
      const parsed = ParseDecklistErrorResponseSchema.safeParse(
        await response.json().catch(() => null),
      )
      throw new Error(parsed.success ? parsed.data.errors.join(' ') : 'Could not save your deck.')
    }
    return { saved: await readJson(response, DeckViewSchema) }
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
    for (const session of this.sessions) {
      if (session.pending && session.snapshot().id === id) {
        return session
      }
    }
    const raw = isBrowserDeck(id) ? this.browser.find(id) : await this.readDeck(id)
    if (!raw) {
      throw new Error('This deck is no longer in this browser.')
    }
    return this.session(savedDeck(raw, await this.loadMetadata([raw])), raw)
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

  /** A deck whose last changes could not be saved after its screen closed. */
  unsaved(): DeckSession | null {
    return [...this.sessions].find(({ snapshot }) => snapshot().save === 'failed') ?? null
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
    const generation = this.generation
    const version = ++this.selectionVersion
    this.selectedId = id
    const current = () => generation === this.generation && version === this.selectionVersion
    this.commit({ selectedDeck: null, loadingDetail: true, error: null })
    try {
      const raw = await this.readDeck(id)
      const deck = savedDeck(raw, await this.loadMetadata([raw]))
      if (!current()) {
        return null
      }
      this.commit({ selectedDeck: deck })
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

  draft(deck?: DeckContent & { id?: string }): DeckDraft {
    const accountId = this.state.accountId
    if (!accountId) {
      throw new Error('Sign in to edit a deck.')
    }
    return {
      accountId,
      id: deck?.id ?? null,
      name: deck?.name ?? '',
      format: deck?.format ?? 'Timeless',
      cards: [...(deck?.cards ?? [])],
      sideboard: [...(deck?.sideboard ?? [])],
      commandZone: [...(deck?.commandZone ?? [])],
    }
  }

  /**
   * Saves any deck the server can store. Whether it may be played is not its concern. A new name
   * alone (`sameCards`) leaves the deck the cards it has by now, which another tab may have changed.
   */
  async saveDeck(draft: DeckDraft, sameCards = false): Promise<SavedDeck | null> {
    if (!this.state.accountId || draft.accountId !== this.state.accountId) {
      throw new Error('Your account changed. Reopen this deck before saving.')
    }
    if (this.state.mutating) {
      throw new Error('Wait for the current deck change to finish.')
    }
    const generation = this.generation
    const selection = this.selectionVersion
    const current = () => generation === this.generation
    this.commit({ mutating: true, error: null })
    try {
      const rows = (cards: LibraryCard[]) =>
        cards.map(({ name, quantity }) => ({ cardName: name, quantity }))
      const { format, mainDeck, sideboard, commandZone } =
        sameCards && draft.id
          ? await this.readDeck(draft.id)
          : {
              format: draft.format,
              mainDeck: rows(draft.cards),
              sideboard: rows(draft.sideboard),
              commandZone: rows(draft.commandZone),
            }
      if (!current()) {
        return null
      }
      const response = await this.request(
        draft.id ? `/api/decks/${encodeURIComponent(draft.id)}` : '/api/decks',
        {
          method: draft.id ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerId: draft.accountId,
            name: draft.name,
            format,
            mainDeck,
            sideboard,
            commandZone,
          }),
        },
      )
      if (!response.ok) {
        const parsed = ParseDecklistErrorResponseSchema.safeParse(
          await response.json().catch(() => null),
        )
        throw new Error(parsed.success ? parsed.data.errors.join(' ') : 'Could not save your deck.')
      }
      const raw = await readJson(response, DeckViewSchema)
      const deck = savedDeck(raw, await this.loadMetadata([raw]))
      if (!current()) {
        return null
      }
      const selectSaved = selection === this.selectionVersion
      if (selectSaved) {
        this.selectionVersion++
        this.selectedId = deck.id
      }
      if (selectSaved) {
        this.commit({ selectedDeck: deck, loadingDetail: false })
      }
      await this.listed(raw)
      return current() ? deck : null
    } catch (error) {
      if (!current()) {
        return null
      }
      this.commit({ error: error instanceof Error ? error.message : 'Could not save your deck.' })
      throw error
    } finally {
      if (current()) {
        this.commit({ mutating: false })
      }
    }
  }

  async deleteDeck(id: string): Promise<boolean> {
    if (this.state.mutating) {
      return false
    }
    const generation = this.generation
    this.commit({ mutating: true, error: null })
    try {
      if (isBrowserDeck(id)) {
        this.browser.delete(id)
      } else {
        const response = await this.request(`/api/decks/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        })
        if (!response.ok) {
          throw new Error('Could not delete your deck. Try again.')
        }
      }
      if (generation !== this.generation) {
        return false
      }
      this.listVersion++
      if (this.selectedId === id) {
        this.selectionVersion++
        this.selectedId = null
        this.commit({ selectedDeck: null, loadingDetail: false })
      }
      this.accountDecks = this.accountDecks.filter((deck) => deck.id !== id)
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
      if (generation === this.generation) {
        this.commit({ mutating: false })
      }
    }
  }
}

export const decksStore = new DecksStore()
