import { BrowserDeckRejected, type BrowserEngine } from '@engine/worker/browser-engine'
import { CheckedDecklistSchema } from '@shared/cards/parse-decklist'
import type { GreStartConfig } from './start'

/** A rebuild launches the same game, with the AI cuts it replays. */
export function browserLaunch(
  config: GreStartConfig,
  aiCuts?: number[] | null,
): Parameters<BrowserEngine['createMatch']> {
  return [
    config.seat1Deck ?? '',
    config.seat2Deck ?? '',
    config.seed!,
    config.gameType === 'draft' || config.gameType === 'sealed'
      ? 'constructed'
      : (config.gameType as 'constructed' | 'commander' | 'puzzle'),
    config.matchId,
    config.gameType === 'puzzle'
      ? { id: config.challengeId!, text: config.puzzleText! }
      : undefined,
    aiCuts,
    config.additionalAiDecks,
  ]
}

/** Refuses a saved deck with cards its format does not allow, which the engine would play. */
export async function checkSavedDecks(
  engine: BrowserEngine,
  config: GreStartConfig,
): Promise<void> {
  const decks = [config.seat1Deck, config.seat2Deck, ...(config.additionalAiDecks ?? [])]
  for (const seat of config.savedDecks!) {
    const { errors } = CheckedDecklistSchema.parse(
      await engine.checkDecklist(
        decks[seat - 1] ?? '',
        config.gameType === 'commander' ? 'commander' : undefined,
        false,
      ),
    )
    if (errors[0]) {
      throw new BrowserDeckRejected(seat, 'invalid', errors[0])
    }
  }
}
