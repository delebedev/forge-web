import { localStore } from '@shared/browser-storage'
import {
  ANALYTICS_RELEASE,
  CROSS_BUILD_VERIFICATION_FAILURES,
  type GameResumeReason,
} from '@shared/observability/analytics'
import { SAVED_MATCH_TTL_MS, type SavedMatch, type SavedMatchStorage } from './saved-match'
import type { LiveMatchMarkers } from './browser-match-marker'
import { untilAborted } from './saved-match-idb'
import { readSavedMatch } from './saved-match-retirement'
import { isHandshakeOnly } from './saved-match-plan'

const LAST_FAILURE = 'forge:gre:lastResumeFailure'
const RELEASE_PROBE_MS = 3000
const incompatibleReasons = new Set<GameResumeReason>([
  'decision-differs',
  'checkpoint-state-id-differs',
  'reconnect-state-id-differs',
  'reconnect-state-missing',
  'state-differs',
  'random-differs',
  'ai-search-unrepeatable',
  'engine-changed',
  ...CROSS_BUILD_VERIFICATION_FAILURES,
  'cross-build-already-tried',
  'journal-truncated',
])

type ResumeStatus = 'ready' | 'retry' | 'incompatible' | 'check'
type Failure = {
  attemptId: string
  page: string
  engine?: string
  /** The match's own engine does not speak this page's protocol. */
  foreign?: true
  status: 'retry' | 'incompatible'
}

export type SavedResumeOffer =
  { saved: SavedMatch; status: ResumeStatus } | { saved: null; status: 'storage-unavailable' }

export function rememberResumeFailure(
  attemptId: string | undefined,
  reason: GameResumeReason,
  engine?: string,
  foreign?: boolean,
): void {
  if (!attemptId || reason === 'not-saved' || reason === 'expired') {
    return
  }
  localStore.setItem(
    LAST_FAILURE,
    JSON.stringify({
      attemptId,
      page: ANALYTICS_RELEASE,
      status: incompatibleReasons.has(reason) ? 'incompatible' : 'retry',
      engine,
      ...(foreign ? { foreign } : {}),
    } satisfies Failure),
  )
}

function previousFailure(attemptId?: string): Failure | undefined {
  try {
    const failure = JSON.parse(localStore.getItem(LAST_FAILURE) ?? 'null') as Failure | null
    if (
      failure &&
      (!attemptId || failure.attemptId === attemptId) &&
      failure.page === ANALYTICS_RELEASE
    ) {
      return failure
    }
  } catch {
    // An unreadable notice never prevents retry.
  }
  return undefined
}

export async function loadSavedResumeOffer(
  storage: SavedMatchStorage | null,
  activeAttempt: string | undefined,
  markers: LiveMatchMarkers,
  engineFor: (engineBuild: string | undefined) => Promise<string>,
): Promise<SavedResumeOffer | null> {
  if (!storage) {
    return null
  }
  const saved = await readSavedMatch(storage).catch(() => undefined)
  if (saved === undefined) {
    return previousFailure() ? { saved: null, status: 'storage-unavailable' } : null
  }
  if (!saved || saved.attemptId === activeAttempt || (await isHandshakeOnly(saved))) {
    return null
  }
  try {
    if (Date.now() - saved.savedAt > SAVED_MATCH_TTL_MS) {
      await storage.remove(saved.attemptId)
      return null
    }
    if (await markers.runningElsewhere(saved.attemptId)) {
      return null
    }
    return { saved, status: await savedResumeStatus(saved, storage, engineFor) }
  } catch {
    return { saved, status: 'check' }
  }
}

async function savedResumeStatus(
  saved: SavedMatch,
  storage: SavedMatchStorage,
  engineFor: (engineBuild: string | undefined) => Promise<string>,
): Promise<ResumeStatus> {
  const failure = previousFailure(saved.attemptId)
  const spent = await storage.crossBuildSpent(saved.attemptId).catch(() => undefined)
  if (spent === undefined) {
    return 'check'
  }
  if (!spent && failure?.status !== 'incompatible') {
    return failure?.status ?? 'ready'
  }
  if (!spent && !failure?.engine) {
    return 'incompatible'
  }
  // A newer engine may open this save, and a spent trial does not bar its original engine.
  const engine = await untilAborted(
    engineFor(failure?.foreign ? undefined : saved.config.engineBuild),
    AbortSignal.timeout(RELEASE_PROBE_MS),
  ).catch(() => undefined)
  if (!engine) {
    return 'check'
  }
  return (spent && engine !== saved.config.engineBuild) || engine === failure?.engine
    ? 'incompatible'
    : 'ready'
}
