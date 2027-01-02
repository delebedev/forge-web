import { printedName } from '@shared/cards/printed-name'
import type { DeckDetail } from '@shared/api/contracts'
import { sessionStore } from '@shared/browser-storage'
import { withoutPastedName } from '@shared/cards/pasted-deck-id'
import type { GreStartConfig } from './start'

const STORAGE_KEY = 'forge:gre:lastMatchConfig'

export const DEFAULT_GRE_PLAYER_DECK = '20 Raging Goblin\n20 Shock\n20 Mountain'
export const DEFAULT_GRE_OPPONENT_DECK = '60 Plains'

export function deckDetailToGreDeck(deck: DeckDetail | null | undefined): string | null {
  const content = deck?.content?.trim()
  if (content) {
    return content
  }
  const cards = deck?.cards ?? []
  if (cards.length === 0) {
    return null
  }
  return cards.map((card) => `${card.quantity} ${printedName(card)}`).join('\n')
}

export function saveGreMatchConfig(config: GreStartConfig): void {
  if (!config.privateMatch) {
    sessionStore.setItem(STORAGE_KEY, JSON.stringify(config))
  }
}

export function clearGreMatchConfig(): void {
  if (!onPositionPage()) {
    sessionStore.removeItem(STORAGE_KEY)
  }
}

// A position tab may inherit sessionStorage from the tab that opened it.
function onPositionPage(): boolean {
  return /^\/play\/position\/?$/.test(globalThis.location?.pathname ?? '')
}

const NOTICE_KEY = 'forge:gre:unavailable'

const NOTICES = {
  unavailable: 'Your previous game is no longer available.',
  'not-started': 'Your game could not start.',
}

/** Leaves the next setup page, or puzzle, the reason the last game is not running. */
export function savePreviousGameNotice(notice: keyof typeof NOTICES): void {
  sessionStore.setItem(NOTICE_KEY, notice)
}

/** The line `savePreviousGameNotice` left, until it is cleared. */
export function previousGameNotice(): string | null {
  const notice = sessionStore.getItem(NOTICE_KEY)
  return notice === 'unavailable' || notice === 'not-started' ? NOTICES[notice] : null
}

export function clearPreviousGameNotice(): void {
  sessionStore.removeItem(NOTICE_KEY)
}

const RELEASE_RESUME_KEY = 'forge:gre:resumeAfterReload'

/** Remembers the attempt a reload onto the live release interrupts; false when it cannot. */
export function saveReleaseResume(attemptId: string): boolean {
  return sessionStore.setItem(RELEASE_RESUME_KEY, attemptId)
}

/** Reads and forgets the attempt saved by `saveReleaseResume`. */
export function takeReleaseResume(): string | null {
  const attemptId = sessionStore.getItem(RELEASE_RESUME_KEY)
  sessionStore.removeItem(RELEASE_RESUME_KEY)
  return attemptId
}

export function loadGreMatchConfig(): GreStartConfig | null {
  if (onPositionPage()) {
    return null
  }
  const raw = sessionStore.getItem(STORAGE_KEY)
  if (!raw) {
    return null
  }
  const config = parseGreMatchConfig(raw)
  if (!config) {
    sessionStore.removeItem(STORAGE_KEY)
    savePreviousGameNotice('unavailable')
  }
  return config
}

export function parseGreMatchConfig(raw: string): GreStartConfig | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (
      parsed['execution'] !== 'browser' ||
      parsed['spectatorMode'] === true ||
      (parsed['matchId'] && typeof parsed['attemptId'] !== 'string')
    ) {
      return null
    }
    const config: GreStartConfig = { execution: 'browser' }
    if (parsed['execution'] === 'browser') {
      config.execution = parsed['execution']
    }
    if (typeof parsed['courseEvent'] === 'string' && Number.isSafeInteger(parsed['courseGame'])) {
      config.courseEvent = parsed['courseEvent']
      config.courseSeed = Number.isSafeInteger(parsed['courseSeed'])
        ? Number(parsed['courseSeed'])
        : null
      config.courseGame = Number(parsed['courseGame'])
    }
    if (typeof parsed['attemptId'] === 'string') {
      config.attemptId = parsed['attemptId']
    }
    if (typeof parsed['replayAttemptId'] === 'string') {
      config.replayAttemptId = parsed['replayAttemptId']
    }
    if (parsed['reloadStarted'] === true) {
      config.reloadStarted = true
    }
    if (Number.isSafeInteger(parsed['seed']) && Number(parsed['seed']) >= 0) {
      config.seed = Number(parsed['seed'])
    }
    if (typeof parsed['frontendBuild'] === 'string') {
      config.frontendBuild = parsed['frontendBuild']
    }
    if (typeof parsed['engineBuild'] === 'string') {
      config.engineBuild = parsed['engineBuild']
    }
    if (typeof parsed['seat1Deck'] === 'string') {
      config.seat1Deck = parsed['seat1Deck']
    }
    if (typeof parsed['seat2Deck'] === 'string') {
      config.seat2Deck = parsed['seat2Deck']
    }
    if (parsed['additionalAiDecks'] != null) {
      const decks = parsed['additionalAiDecks']
      if (
        parsed['gameType'] !== 'commander' ||
        !Array.isArray(decks) ||
        decks.length !== 2 ||
        !decks.every((deck) => typeof deck === 'string' && deck.trim())
      ) {
        return null
      }
      config.additionalAiDecks = decks
    }
    if (Array.isArray(parsed['savedDecks'])) {
      config.savedDecks = parsed['savedDecks'].filter(Number.isSafeInteger)
    }
    if (typeof parsed['challengeId'] === 'string') {
      config.challengeId = parsed['challengeId']
    }
    if (typeof parsed['puzzleText'] === 'string') {
      config.puzzleText = parsed['puzzleText']
    }
    if (!config.challengeId && typeof parsed['puzzle'] === 'string') {
      if (!parsed['puzzle'].trim() || !config.puzzleText?.trim()) {
        return null
      }
      config.challengeId = parsed['puzzle']
    }
    if (typeof parsed['turnLimit'] === 'number') {
      config.turnLimit = parsed['turnLimit']
    }
    if (parsed['twoHeadedGiant'] === true) {
      if (config.additionalAiDecks?.length !== 2) {
        return null
      }
      config.twoHeadedGiant = true
    }
    if (parsed['archenemy'] === true) {
      if (config.twoHeadedGiant || config.additionalAiDecks?.length !== 2) {
        return null
      }
      config.archenemy = true
    }
    if (isGreGameType(parsed['gameType'])) {
      config.gameType = parsed['gameType']
    }
    if (typeof parsed['matchId'] === 'string') {
      config.matchId = parsed['matchId']
    }
    if (typeof parsed['deckId'] === 'string') {
      config.deckId = withoutPastedName(parsed['deckId'], config.seat1Deck ?? '')
    }
    if (
      typeof parsed['opponentPreconId'] === 'string' &&
      parsed['opponentPreconId'].startsWith('precon:')
    ) {
      config.opponentPreconId = parsed['opponentPreconId']
    }
    if (typeof parsed['returnPath'] === 'string') {
      config.returnPath = parsed['returnPath']
    }
    if (typeof parsed['label'] === 'string') {
      config.label = parsed['label']
    }
    if (typeof parsed['objective'] === 'string') {
      config.objective = parsed['objective']
    }
    return config.seat1Deck || config.seat2Deck || config.challengeId || config.matchId
      ? config
      : null
  } catch {
    return null
  }
}

function isGreGameType(value: unknown): value is NonNullable<GreStartConfig['gameType']> {
  return (
    value === 'constructed' ||
    value === 'commander' ||
    value === 'brawl' ||
    value === 'oathbreaker' ||
    value === 'puzzle' ||
    value === 'draft' ||
    value === 'sealed'
  )
}
