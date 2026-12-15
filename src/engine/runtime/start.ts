import type { EngineRuntimeName } from '@shared/observability/analytics'

export type GreGameType =
  'constructed' | 'commander' | 'brawl' | 'oathbreaker' | 'puzzle' | 'draft' | 'sealed'

export type GreStartConfig = {
  execution?: 'browser'
  /** An invite-only match whose gameplay stays in the two players' browsers. */
  privateMatch?: boolean
  /** A limited course game: its event and the number of games the course had finished before it. */
  courseEvent?: string
  courseSeed?: number | null
  courseGame?: number
  attemptId?: string
  /** The attempt's one automatic restart on a fresh engine after its first start failed. */
  autoRetry?: boolean
  seed?: number
  frontendBuild?: string
  engineBuild?: string
  /** The engine runtime that ran the match, once it has started. */
  engineRuntime?: EngineRuntimeName
  seat1Deck?: string
  seat2Deck?: string
  challengeId?: string
  puzzleText?: string
  turnLimit?: number
  gameType?: GreGameType
  matchId?: string
  deckId?: string
  returnPath?: string
  label?: string
  objective?: string
}
