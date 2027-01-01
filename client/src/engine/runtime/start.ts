import type { TableRole } from '@shared/observability/analytics'

export type GreGameType =
  'constructed' | 'commander' | 'brawl' | 'oathbreaker' | 'puzzle' | 'draft' | 'sealed'

/** The match format, including variants that use the same deck rules. */
export function gameFormat<T extends GreGameType>(
  gameType: T,
  config: Pick<GreStartConfig, 'twoHeadedGiant' | 'archenemy'>,
) {
  if (gameType !== 'commander') {
    return gameType
  }
  if (config.archenemy) {
    return 'commander-archenemy'
  }
  return config.twoHeadedGiant ? 'commander-2hg' : gameType
}

export type GreStartConfig = {
  execution?: 'browser'
  /** A table or position: no statistics but a table's (`tableRole`), saves or error reports, and no recording but a table host's. */
  privateMatch?: boolean
  /** A table's game that statistics count here; a guest's reload leaves it out, since its first page counted it. */
  tableRole?: TableRole
  /** The seats people play at a table. Only the host's page sets it, and it records the game for all of them. */
  people?: number[]
  /** A limited course game: its event and the number of games the course had finished before it. */
  courseEvent?: string
  courseSeed?: number | null
  courseGame?: number
  attemptId?: string
  /** The game's first attempt, kept by a resume and "Recover game": the upload and `statsId` use it. */
  replayAttemptId?: string
  /** The attempt's one automatic restart on a fresh engine after its first start failed. */
  autoRetry?: boolean
  /** A reload already started this launch again, and no match has existed since. */
  reloadStarted?: boolean
  seed?: number
  frontendBuild?: string
  engineBuild?: string
  seat1Deck?: string
  seat2Deck?: string
  twoHeadedGiant?: boolean
  archenemy?: boolean
  additionalAiDecks?: string[]
  /** The seats, from 1, whose decks the player saved. Decks save with any card, so the rules are checked here. */
  savedDecks?: number[]
  challengeId?: string
  puzzleText?: string
  turnLimit?: number
  gameType?: GreGameType
  matchId?: string
  /** Recover game can replace the engine match ID; the original one still joins board reports. */
  traceMatchId?: string
  deckId?: string
  /** The bundled Constructed deck the computer plays, if any. */
  opponentPreconId?: string
  returnPath?: string
  label?: string
  objective?: string
}

/** Everyone in the game a config starts, and the people among them. */
export function gameSize({ additionalAiDecks, people }: GreStartConfig) {
  return { seats: 2 + (additionalAiDecks?.length ?? 0), people: people?.length ?? 1 }
}
