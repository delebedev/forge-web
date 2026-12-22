// The prompts `bun run engine:messages` records, one saved file each.
import type { PromptView } from '@engine/state/gre-prompt-types'
import type { Player } from './saved-engine-messages.ts'

export interface Scenario {
  /** Repository path of the puzzle the game starts from. */
  puzzle: string
  seed?: number
  /** The prompt the saved messages end with. */
  prompt: PromptView['kind']
  /** The player's moves up to that prompt; with none, it is the first one. */
  play: (player: Player) => Promise<void>
}

const menace = (blockers: string[]): Scenario => ({
  puzzle: 'leyline/data/puzzles/menace-block-declaration.pzl',
  prompt: 'blockers',
  play: async (player) => {
    await player.passUntil('blockers')
    for (const blocker of blockers) {
      await player.block(blocker, 'Phyrexian Fleshgorger')
    }
  },
})

/** By saved file name. */
export const scenarios: Record<string, Scenario> = {
  'fabricate-counter-or-servo': {
    puzzle: 'e2e/fixtures/fabricate-granted.pzl',
    prompt: 'optionalAction',
    play: async (player) => {
      await player.cast('Grizzly Bears')
      await player.passUntil('optionalAction')
    },
  },
  'choose-card-type': {
    puzzle: 'e2e/fixtures/winding-way-type-choice.pzl',
    prompt: 'selectN',
    play: async (player) => {
      await player.cast('Winding Way')
      await player.passUntil('selectN')
    },
  },
  'menace-one-blocker': menace(['Walking Corpse']),
  'menace-two-blockers': menace(['Walking Corpse', 'Grizzly Bears']),
}
