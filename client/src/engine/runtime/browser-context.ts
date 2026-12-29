import { authStore } from '@shared/auth/auth'
import { statsId, type BrowserAnalyticsContext } from '@shared/observability/analytics'
import type { GreStartConfig } from './start'

/** The analytics context of a browser match's events; null for a match that is not one. */
export function browserContext(
  config: GreStartConfig | null,
  engineBuild?: string,
): BrowserAnalyticsContext | null {
  if (
    config?.execution !== 'browser' ||
    config.privateMatch ||
    !config.attemptId ||
    !config.matchId ||
    !config.gameType
  ) {
    return null
  }
  return {
    execution: 'browser',
    attemptId: config.attemptId,
    matchId: config.matchId,
    statsId: statsId(config),
    gameType: config.gameType,
    accountId: authStore.player?.id,
    deckId: config.deckId,
    frontendBuild: config.frontendBuild,
    engineBuild: engineBuild || config.engineBuild,
    ...(config.autoRetry ? { autoRetry: true } : {}),
  }
}
