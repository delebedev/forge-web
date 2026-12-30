import { isRecord } from '@engine/state/gre-records'
import {
  BrowserDeckRejected,
  BrowserEngineFailure,
  type BrowserEngine,
} from '@engine/worker/browser-engine'
import { BrowserRecoveryError } from '@engine/worker/browser-match-recovery'
import { CheckedDecklistSchema } from '@shared/cards/parse-decklist'
import type { BrowserFailureDiagnostic, GameResumeReason } from '@shared/observability/analytics'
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

/**
 * The engine died under a running match, so a fresh worker may carry the match on. A silent worker
 * (a missed heartbeat) counts, since a browser can end one without an error; an engine that still
 * runs but stopped progressing does not, nor does an answer that timed out (a hung engine would
 * hang again and only delay the stopped panel) or a failed download.
 */
export function engineDied({ category, kind }: BrowserFailureDiagnostic): boolean {
  return category === 'heartbeat' || (/^(worker|runtime)$/.test(category) && kind !== 'timeout')
}

export class PositionRejected extends Error {}

// Validation opens a temporary game and requires an idle engine. On Retry the previous
// game stays open until createMatch replaces it. Reuse only the exact opening we checked.
const validatedOpening = new WeakMap<BrowserEngine, string>()

/** Forge can skip an unknown card when loading a position. Check the whole setup first. */
export async function checkBrowserSetup(
  engine: BrowserEngine,
  config: GreStartConfig,
): Promise<void> {
  if (config.privateMatch && config.gameType === 'puzzle') {
    const text = config.puzzleText!
    if (text && validatedOpening.get(engine) === text) {
      return
    }
    const result = await engine.validatePuzzle(text)
    if (!isRecord(result) || result['status'] !== 'Loaded') {
      throw new PositionRejected('This position is unsupported. Ask for a fresh link.')
    }
    validatedOpening.set(engine, text)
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
    recoveryDecision: error instanceof BrowserRecoveryError ? error.decision : undefined,
  }
}

/** Why a saved match did not come back, from the failure of its rebuild. */
export function resumeFailureReason(diagnostic: BrowserFailureDiagnostic): GameResumeReason {
  return (
    diagnostic.recoveryReason ??
    (diagnostic.kind === 'timeout' ? 'replay-timeout' : 'engine-failed')
  )
}
