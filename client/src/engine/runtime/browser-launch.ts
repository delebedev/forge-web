import { isRecord } from '@engine/state/gre-records'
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

export class PositionRejected extends Error {}

/** Forge can skip an unknown card when loading a position. Check the whole setup first. */
export async function checkBrowserSetup(
  engine: BrowserEngine,
  config: GreStartConfig,
): Promise<void> {
  if (config.privateMatch && config.gameType === 'puzzle') {
    const result = await engine.validatePuzzle(config.puzzleText!)
    if (!isRecord(result) || result['status'] !== 'Loaded') {
      throw new PositionRejected('This position is unsupported. Ask for a fresh link.')
    }
    return
  }
  const decks = [config.seat1Deck, config.seat2Deck, ...(config.additionalAiDecks ?? [])]
  for (const seat of config.savedDecks ?? []) {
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
