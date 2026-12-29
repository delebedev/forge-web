import {
  BrowserDeckRejected,
  BrowserEngineFailure,
  type BrowserEngine,
} from '@engine/worker/browser-engine'
import { BrowserRecoveryError } from '@engine/worker/browser-match-recovery'
import { CheckedDecklistSchema } from '@shared/cards/parse-decklist'
import type { BrowserFailureDiagnostic } from '@shared/observability/analytics'
import { SavedMatchReplaced } from './saved-match'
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

export function rebuildFailure(
  error: unknown,
  lastStage: BrowserFailureDiagnostic['lastStage'],
  step: 'start' | 'replay' | 'save' | 'timeout',
  crossBuild?: boolean,
): BrowserFailureDiagnostic {
  if (step === 'timeout') {
    return { category: 'runtime', operation: 'match', kind: 'timeout', lastStage }
  }
  if (error instanceof BrowserEngineFailure) {
    return error.diagnostic
  }
  const stepReason = {
    start: 'match-start-failed',
    replay: 'replay-threw',
    save: 'save-commit-failed',
  } as const
  const recoveryReason =
    error instanceof BrowserRecoveryError
      ? error.reason
      : error instanceof SavedMatchReplaced
        ? crossBuild
          ? 'cross-build-save-changed'
          : 'save-changed'
        : stepReason[step]
  return {
    category: 'runtime',
    operation: 'recovery',
    kind: 'replay-error',
    lastStage,
    recoveryReason,
    recoverySequence: error instanceof BrowserRecoveryError ? error.sequence : undefined,
  }
}
