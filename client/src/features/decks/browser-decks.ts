/**
 * Decks kept in this browser, for players without an account. `DecksStore` moves them to the
 * account once there is one; those it could not move stay here.
 */
import { z } from 'zod'
import { DeckViewSchema } from '@contract/wire-schemas'
import { localStore, type PageStorage } from '@shared/browser-storage'
import { formatDecklist } from '@shared/cards/parse-decklist'
import { pastedDeckId } from '@shared/cards/pasted-deck-id'
import type { DeckKeeper, StoredDeck } from './deck-session'
import type { DeckView } from './deck-value'

export const BROWSER_DECKS_KEY = 'forge:decks'
// Older pages rewrite the entire array with their own schema on every edit.
export const PRINTED_DECKS_KEY = 'forge:decks:printed'
const MOVED_DECKS_KEY = 'forge:decks:moved'
export const NOT_KEPT =
  'This browser could not keep the deck, so it is gone when you close the page. Free some space or allow this site to store data.'

/** Every other deck's id comes from the server or names a ready-made one. */
export const isBrowserDeck = (id: string | null | undefined): boolean =>
  Boolean(id?.startsWith('pasted:'))

/**
 * A deck's way from this browser to one account. It stays after the move: the old id still leads to
 * the deck, and a move whose answer was lost goes on with the same account deck.
 */
const MoveSchema = z.object({
  id: z.string(),
  playerId: z.string(),
  /** The account deck's id, chosen here. */
  deckId: z.string(),
  /** What the account was sent since it last answered, and what it held then. */
  sent: z.array(DeckViewSchema),
})
export type DeckMove = z.infer<typeof MoveSchema>

const contents = ({ name, format, mainDeck, sideboard, commandZone, companions }: StoredDeck) =>
  JSON.stringify([
    name,
    format,
    ...[mainDeck, sideboard, commandZone, companions ?? []].map((rows) =>
      rows.map(({ cardName, quantity, printing }) => [
        cardName,
        quantity,
        printing?.setCode,
        printing?.collectorNumber,
      ]),
    ),
  ])

export const sameDeck = (a: StoredDeck, b: StoredDeck) => contents(a) === contents(b)

function listOf(deck: StoredDeck): string {
  const rows = (cards: StoredDeck['mainDeck']) =>
    cards.map(({ cardName, quantity, printing }) => ({
      card: { name: cardName, printing },
      quantity,
    }))
  return formatDecklist({
    mainboard: rows(deck.mainDeck),
    sideboard: rows(deck.sideboard),
    commandZone: rows(deck.commandZone),
    ...(deck.companions && { companions: rows(deck.companions) }),
  })
}

export class BrowserDecks implements DeckKeeper {
  private readonly storage: PageStorage
  constructor(storage: PageStorage = localStore) {
    this.storage = storage
  }

  list(): DeckView[] {
    return [...this.read(PRINTED_DECKS_KEY), ...this.read(BROWSER_DECKS_KEY)]
  }

  private read(key: string): DeckView[] {
    return this.rows(key, DeckViewSchema)
  }

  private rows<T>(key: string, schema: z.ZodType<T>): T[] {
    try {
      const stored: unknown = JSON.parse(this.storage.getItem(key) ?? '[]')
      // One unreadable deck does not hide the others.
      return (Array.isArray(stored) ? stored : []).flatMap((deck) => {
        const parsed = schema.safeParse(deck)
        return parsed.success ? [parsed.data] : []
      })
    } catch {
      return []
    }
  }

  find(id: string): DeckView | null {
    return this.list().find((deck) => deck.id === id) ?? null
  }

  /** False when only this page holds the decks now. */
  private keep(key: string, decks: DeckView[]): boolean {
    return this.storage.setItem(key, JSON.stringify(decks))
  }

  /**
   * An id that no deck has. It is a hash of the cards, so a list pasted twice would meet its first
   * copy, which the player may have edited since. The id of a moved deck still leads to that one.
   */
  private freeId(decks: DeckView[], deck: StoredDeck): string {
    const list = listOf(deck)
    const moves = this.moves()
    for (let copy = 1; ; copy++) {
      const id = pastedDeckId(copy === 1 ? list : `${list}\n${copy}`)
      if (![...decks, ...moves].some((other) => other.id === id)) {
        return id
      }
    }
  }

  write(
    id: string | null,
    deck: StoredDeck,
    replaces: StoredDeck | null,
  ): ReturnType<DeckKeeper['write']> {
    const printed = this.read(PRINTED_DECKS_KEY)
    const ordinary = this.read(BROWSER_DECKS_KEY)
    const inPrinted = id
      ? printed.some((row) => row.id === id)
      : [deck.mainDeck, deck.sideboard, deck.commandZone, deck.companions ?? []].some((rows) =>
          rows.some((row) => row.printing),
        )
    const decks = inPrinted ? printed : ordinary
    const at = decks.findIndex((other) => other.id === id)
    const current = decks[at]
    if (current && replaces && !sameDeck(current, replaces) && !sameDeck(current, deck)) {
      return Promise.resolve({ newer: current })
    }
    const { name, format, mainDeck, sideboard, commandZone, companions } = deck
    const saved = {
      id: current?.id ?? id ?? this.freeId([...printed, ...ordinary], deck),
      playerId: '',
      name,
      format,
      mainDeck,
      sideboard,
      commandZone,
      ...(companions?.length && { companions }),
    }
    if (current) {
      decks[at] = saved
    } else {
      decks.unshift(saved)
    }
    const kept = this.keep(inPrinted ? PRINTED_DECKS_KEY : BROWSER_DECKS_KEY, decks)
    return Promise.resolve({ saved, ...(!kept && { problem: NOT_KEPT }) })
  }

  private moves(): DeckMove[] {
    return this.rows(MOVED_DECKS_KEY, MoveSchema)
  }

  move(id: string, playerId: string): DeckMove | null {
    return this.moves().find((move) => move.id === id && move.playerId === playerId) ?? null
  }

  /** The account's id for a deck that left this browser. */
  movedTo(id: string, playerId: string): string | null {
    const move = this.move(id, playerId)
    return move && !this.find(id) ? move.deckId : null
  }

  /** False when the browser does not keep it, so a page load would forget the move. */
  keepMove(move: DeckMove): boolean {
    const before = this.storage.getItem(MOVED_DECKS_KEY)
    const others = this.moves().filter(
      ({ id, playerId }) => id !== move.id || playerId !== move.playerId,
    )
    if (this.storage.setItem(MOVED_DECKS_KEY, JSON.stringify([move, ...others]))) {
      return true
    }
    if (before === null) {
      this.storage.removeItem(MOVED_DECKS_KEY)
    } else {
      this.storage.setItem(MOVED_DECKS_KEY, before)
    }
    return false
  }

  /** Lets go of a deck the account has. False when it changed since it was sent. */
  release(sent: DeckView): boolean {
    const now = this.find(sent.id)
    if (now && !sameDeck(now, sent)) {
      return false
    }
    this.delete(sent.id)
    return true
  }

  delete(id: string): void {
    for (const key of [PRINTED_DECKS_KEY, BROWSER_DECKS_KEY]) {
      const decks = this.read(key)
      if (decks.some((deck) => deck.id === id)) {
        this.keep(
          key,
          decks.filter((deck) => deck.id !== id),
        )
        return
      }
    }
  }
}
