// The prompts `bun run engine:messages` records, one saved file each.
import { ManaColor } from '@engine/generated/gre'
import type { PromptView } from '@engine/state/gre-prompt-types'
import type { Player } from './saved-engine-messages.ts'

export interface Scenario {
  /** Repository path of the puzzle the game starts from. */
  puzzle: string
  seed?: number
  /** The prompt the saved messages end with, or `priority` for none. */
  prompt: PromptView['kind'] | 'priority'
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

/** Casts Apostle's Blessing on Grizzly Bears and lets it resolve up to the choice of quality. */
async function protect(player: Player, color: ManaColor): Promise<void> {
  await player.cast("Apostle's Blessing")
  await player.payWith(color)
  await player.target('Grizzly Bears')
  await player.passUntil('selectN')
}

/** Taps the Forest for an optional payment and answers Fertile Ground's question. */
async function payWithForest(player: Player, color: string): Promise<void> {
  await player.passUntil('payCosts')
  const { view, controls } = player.prompt('payCosts')
  const forest = view.payCostCandidates?.find(({ name }) => name === 'Tap Forest')
  if (!forest) {
    throw new Error('cannot pay with Forest')
  }
  await controls.pay(forest)
  await player.decision()
  await player.choose(color)
}

/** By saved file name. */
export const scenarios: Record<string, Scenario> = {
  'unpayable-orchard-cast': {
    puzzle: 'e2e/fixtures/unpayable-orchard-cast.pzl',
    prompt: 'priority',
    play: async () => {},
  },
  'lost-keywords': {
    puzzle: 'e2e/fixtures/sludge-monster-lost-keywords.pzl',
    prompt: 'priority',
    play: async (player) => {
      await player.cast('Sludge Monster')
      await player.passUntil('targets')
      await player.target('Serra Angel')
      await player.attack('Serra Angel')
      await player.fullControl()
      await player.cast('Unsummon')
      await player.target('Sludge Monster')
      await player.pass()
    },
  },
  'ring-bearer-leaves': {
    puzzle: 'leyline/data/puzzles/ring-bearer-lifecycle.pzl',
    prompt: 'priority',
    play: async (player) => {
      await player.cast('Claim the Precious')
      await player.target('Centaur Courser')
      await player.passUntil('selectN')
      await player.choose('Grizzly Bears')
      for (const bearer of ['Grizzly Bears', 'Llanowar Elves']) {
        await player.cast('Birthday Escape')
        await player.passUntil('selectN')
        await player.choose(bearer)
      }
      await player.cast('Shock')
      await player.target('Llanowar Elves')
    },
  },
  'fabricate-counter-or-servo': {
    puzzle: 'e2e/fixtures/fabricate-granted.pzl',
    prompt: 'optionalAction',
    play: async (player) => {
      await player.cast('Grizzly Bears')
      await player.passUntil('optionalAction')
    },
  },
  'fabricate-printed': {
    puzzle: 'e2e/fixtures/fabricate-printed.pzl',
    prompt: 'optionalAction',
    play: async (player) => {
      await player.cast('Weaponcraft Enthusiast')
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
  'remove-counters': {
    puzzle: 'e2e/fixtures/hopeful-initiate-counters.pzl',
    prompt: 'payCosts',
    play: async (player) => {
      await player.activate('Hopeful Initiate')
      await player.target('Sol Ring')
      await player.passUntil('payCosts')
    },
  },
  'waterbend-only-lands-left': {
    puzzle: 'e2e/fixtures/waterbend-lands-left.pzl',
    prompt: 'payCosts',
    play: async (player) => {
      await player.activate('Giant Koi')
      await player.payWithEveryHelper()
    },
  },
  'colorless-protection': {
    puzzle: 'e2e/fixtures/protection-colorless.pzl',
    prompt: 'selectN',
    play: async (player) => {
      await player.cast('Angelic Intervention')
      await player.target('Grizzly Bears')
      await player.passUntil('selectN')
    },
  },
  'choose-color': {
    puzzle: 'leyline/data/puzzles/heraldic-banner-static-choice.pzl',
    prompt: 'selectN',
    play: async (player) => {
      await player.cast('Heraldic Banner')
      await player.passUntil('selectN')
    },
  },
  // The enchanted Forest pays all of Mentor of the Meek's {1}.
  'color-question-in-payment': {
    puzzle: 'e2e/fixtures/mana-source-color-question.pzl',
    prompt: 'priority',
    play: async (player) => {
      await player.cast('Memnite')
      await payWithForest(player, 'Blue')
    },
  },
  // It leaves part of Electropotence's {2}{R}, so the payment asks again.
  'color-question-payment-left': {
    puzzle: 'e2e/fixtures/mana-source-color-question-unpaid.pzl',
    prompt: 'payCosts',
    play: async (player) => {
      await player.cast('Memnite')
      await player.passUntil('targets')
      await player.target('Opponent')
      await payWithForest(player, 'Red')
    },
  },
  'search-may-fail': {
    puzzle: 'leyline/data/puzzles/search-prompt-sylvan-ranger.pzl',
    prompt: 'search',
    play: async (player) => {
      await player.cast('Sylvan Ranger')
      await player.passUntil('optionalAction')
      await player.accept()
      await player.passUntil('search')
    },
  },
  'order-library-cards': {
    puzzle: 'e2e/fixtures/optional-shuffle.pzl',
    prompt: 'order',
    play: async (player) => {
      await player.cast('Ponder')
      await player.passUntil('order')
    },
  },
  'split-damage': {
    puzzle: 'leyline/data/puzzles/distribution-arc-lightning.pzl',
    prompt: 'distribution',
    play: async (player) => {
      await player.cast('Arc Lightning')
      await player.target('Coral Merfolk', 'Savannah Lions')
    },
  },
  'graveyard-targets': {
    puzzle: 'leyline/data/puzzles/sevinnes-reclamation-copy.pzl',
    prompt: 'targets',
    play: async (player) => {
      await player.cast("Sevinne's Reclamation")
    },
  },
  'trample-damage': {
    puzzle: 'leyline/data/puzzles/trample-damage-assign.pzl',
    prompt: 'assignDamage',
    play: async (player) => {
      await player.attack('Charging Monstrosaur')
      await player.passUntil('assignDamage')
    },
  },
  'life-or-discard-cost': {
    puzzle: 'e2e/fixtures/life-cost-choice.pzl',
    prompt: 'castingOptions',
    play: async (player) => {
      await player.cast('Bitter Triumph')
    },
  },
  'graveyard-exiled': {
    puzzle: 'e2e/fixtures/live-zone-viewer.pzl',
    prompt: 'priority',
    play: async (player) => {
      // Relic's second ability exiles every graveyard; the pass lets it resolve.
      await player.activate('Relic of Progenitus', 1)
      await player.pass()
    },
  },
  'search-opponent-library': {
    puzzle: 'leyline/data/puzzles/bribery-search-owner.pzl',
    prompt: 'search',
    play: async (player) => {
      await player.cast('Bribery')
      await player.passUntil('targets')
      await player.target('Opponent')
      await player.passUntil('search')
    },
  },
  'protection-mana-choice': {
    puzzle: 'e2e/fixtures/protection-mixed.pzl',
    prompt: 'castingOptions',
    play: async (player) => {
      await player.cast("Apostle's Blessing")
    },
  },
  'protection-quality-choice': {
    puzzle: 'e2e/fixtures/protection-mixed.pzl',
    prompt: 'selectN',
    play: async (player) => {
      await protect(player, ManaColor.Phyrexian)
    },
  },
  'protection-from-artifacts': {
    puzzle: 'e2e/fixtures/protection-mixed.pzl',
    prompt: 'targets',
    play: async (player) => {
      await protect(player, ManaColor.Phyrexian)
      await player.choose('Artifact')
      await player.activate('Aeolipile')
    },
  },
  'protection-from-red': {
    puzzle: 'e2e/fixtures/protection-mixed.pzl',
    prompt: 'targets',
    play: async (player) => {
      await protect(player, ManaColor.White)
      await player.choose('red')
      await player.cast('Shock')
    },
  },
  'spell-on-the-stack': {
    puzzle: 'e2e/fixtures/phone-commander-hand.pzl',
    seed: 42,
    prompt: 'priority',
    play: async (player) => {
      await player.fullControl()
      await player.cast('Llanowar Elves')
    },
  },
}
