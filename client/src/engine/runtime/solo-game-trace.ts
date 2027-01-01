import { featureGates } from '@shared/release/feature-gates'
import { gameHealthAudience } from './game-health'
import { GameTrace } from './game-trace'
import type { GreStore } from './gre-store'
import type { GreStoreObserver, TraceTeardown } from './gre-store-events'
import { attemptVisibility } from './page-visibility'
import { gameSize, type GreStartConfig } from './start'

function sampleShare() {
  if (
    typeof window !== 'undefined' &&
    import.meta.env.MODE !== 'board-review' &&
    window.location &&
    !window.location.pathname.startsWith('/dev/') &&
    gameHealthAudience(window)
  ) {
    return featureGates.observationShare('game_observations')
  }
  return undefined
}

/** One local trace per playable browser deal. TableRoom owns both sides of a table. */
export class SoloGameTrace implements GreStoreObserver {
  private active?: { identity: string; trace: GameTrace; release: () => void }
  private readonly board: GreStore
  private readonly interactive: () => boolean

  constructor(board: GreStore, interactive: () => boolean) {
    this.board = board
    this.interactive = interactive
  }

  gameStarted(config: GreStartConfig, matchId: string) {
    const identity = config.traceMatchId ?? matchId
    if (
      config.execution !== 'browser' ||
      !this.interactive() ||
      !config.attemptId ||
      (config.privateMatch && config.gameType !== 'puzzle') ||
      !config.gameType ||
      config.gameType === 'brawl' ||
      config.gameType === 'oathbreaker'
    ) {
      this.stop()
      return
    }
    if (this.active?.identity === identity) {
      this.active.trace.rejoining(matchId)
      return
    }
    this.stop()
    const share = sampleShare()
    if (share === undefined) {
      return
    }
    const puzzle = config.gameType === 'puzzle'
    const trace = new GameTrace(
      {
        matchId,
        role: 'solo',
        play: 'solo',
        sample_share: share,
        seat: 1,
        people: 1,
        seats: puzzle ? undefined : gameSize(config).seats,
        game_type:
          config.gameType === 'commander' && config.twoHeadedGiant
            ? 'commander-2hg'
            : config.gameType,
      },
      this.board,
      identity,
    )
    const unwatch = this.board.watchMatchNote(() => trace.observe())
    const unhide = attemptVisibility.onHidden(() => trace.hidden())
    const pagehide = (event: PageTransitionEvent) => {
      if (!event.persisted) {
        this.stop('pagehide')
      }
    }
    globalThis.window?.addEventListener?.('pagehide', pagehide)
    this.active = {
      identity,
      trace,
      release: () => {
        unwatch()
        unhide()
        globalThis.window?.removeEventListener?.('pagehide', pagehide)
      },
    }
  }

  gameEnded() {
    this.stop('ended')
  }

  boardDetached(reason: 'completed' | 'left' | 'interrupted', trace?: TraceTeardown) {
    if (trace?.replacement && trace.replacement === this.active?.identity) {
      return
    }
    if (reason === 'interrupted' && !trace?.leaving) {
      this.active?.trace.interrupted()
    } else {
      this.stop(reason === 'completed' ? 'ended' : 'left')
    }
  }

  private stop(via?: 'ended' | 'left' | 'pagehide') {
    if (this.active) {
      this.active.trace.stop(via)
      this.active.release()
      this.active = undefined
    }
  }
}
