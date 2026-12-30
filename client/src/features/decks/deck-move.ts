/**
 * Moves a deck of this browser to the account. The page chooses the account's id for it and keeps
 * that id before it sends anything, so a lost answer or a reload goes on with the same deck.
 */
import { DeckRefused } from './account-decks'
import { sameDeck, type BrowserDecks } from './browser-decks'
import type { DeckKeeper, StoredDeck } from './deck-session'
import type { DeckView } from './deck-value'

/** Only one tab at a time moves decks. A browser that cannot promise that keeps them. */
export async function oneTab(work: () => Promise<void>): Promise<void> {
  // Missing in older browsers and on pages without HTTPS, whatever the types say.
  const locks = globalThis.navigator?.locks as LockManager | undefined
  await locks?.request('forge:decks:move', work)
}

interface Account {
  /** The player this move is for is still signed in. */
  here: () => boolean
  /** The account has this deck already or has room for it. */
  hasRoom: (deckId: string) => boolean
  /** Saves the deck under this id, also when the account has none with it. */
  send: (...deck: Parameters<DeckKeeper['write']>) => ReturnType<DeckKeeper['write']>
}

/**
 * The deck as the account has it, once it left this browser. Null when it stays here. Throws when
 * no deck can move now.
 */
export async function moveDeck(
  browser: BrowserDecks,
  id: string,
  playerId: string,
  { here, hasRoom, send }: Account,
): Promise<DeckView | null> {
  let inAccount: StoredDeck | null = null
  for (;;) {
    const deck = browser.find(id)
    if (!deck || !here()) {
      return null
    }
    const move = browser.move(id, playerId) ?? {
      id,
      playerId,
      deckId: crypto.randomUUID(),
      sent: [],
    }
    const { deckId, sent } = move
    // Any of these may be what the account has, if an answer was lost.
    const maybe = [...sent.filter((other) => !sameDeck(other, deck)), deck]
    if (!hasRoom(deckId) || !browser.keepMove({ ...move, sent: maybe })) {
      return null
    }
    let result: Awaited<ReturnType<DeckKeeper['write']>>
    try {
      const { id: _, playerId: __, ...stored } = deck
      result = await send(deckId, stored, inAccount ?? sent.at(-1) ?? deck)
    } catch (error) {
      if (error instanceof DeckRefused) {
        return null
      }
      throw error
    }
    inAccount = null
    if ('saved' in result) {
      browser.keepMove({ ...move, sent: [deck] })
      if (browser.release(deck)) {
        return result.saved
      }
      // It changed here meanwhile, so that change goes too.
      continue
    }
    const { newer } = result
    if (maybe.some((other) => sameDeck(other, newer))) {
      inAccount = newer
    } else if (sent.length === 1 && sameDeck(sent[0]!, deck)) {
      // The account got this deck and changed it since.
      if (browser.release(deck)) {
        return newer
      }
    } else {
      // Changed in both places: this one becomes a deck of its own.
      browser.keepMove({ ...move, deckId: crypto.randomUUID(), sent: [] })
    }
  }
}
