import { DeckViewSchema } from '@contract/wire-schemas'
import type { apiFetch } from '@shared/api/client'
import { ParseDecklistErrorResponseSchema } from '@shared/api/contracts'
import { readJson } from '@shared/api/decoding'
import type { DeckKeeper } from './deck-session'
import type { DeckView } from './deck-value'

export async function readDecks(request: typeof apiFetch, playerId: string): Promise<DeckView[]> {
  const response = await request(`/api/decks?playerId=${encodeURIComponent(playerId)}`)
  if (!response.ok) {
    throw new Error('Failed to load decks')
  }
  return readJson(response, DeckViewSchema.array())
}

/** The server does not take this deck as it is. */
export class DeckRefused extends Error {}

/** With [create] the deck is made under this id when the account has none with it. */
export async function saveToAccount(
  request: typeof apiFetch,
  playerId: string,
  ...[id, deck, replaces, create]: [...Parameters<DeckKeeper['write']>, create?: boolean]
): ReturnType<DeckKeeper['write']> {
  const response = await request(id ? `/api/decks/${encodeURIComponent(id)}` : '/api/decks', {
    method: id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    // The page may close right after the last change. Such a request is limited in size, and a deck
    // that is made this way is sent again anyway.
    keepalive: !create,
    body: JSON.stringify({
      playerId,
      ...deck,
      companions: deck.companions ?? [],
      ...(id && replaces && { replaces: { ...replaces, companions: replaces.companions ?? [] } }),
      ...(create && { create }),
    }),
  })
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
    const Problem = response.status === 400 ? DeckRefused : Error
    throw new Problem(parsed.success ? parsed.data.errors.join(' ') : 'Could not save your deck.')
  }
  return { saved: await readJson(response, DeckViewSchema) }
}
