export const REVIEW_INTERACTIONS: readonly { title: string; goal: string; puzzle?: string }[] = [
  {
    title: 'Mulligan',
    goal: 'Redraw, keep, then put one card on the bottom.',
  },
  {
    title: 'Kicker',
    goal: 'Kick Burst Lightning for lethal damage.',
    puzzle: 'kicker-burst-lethal',
  },
  {
    title: 'The stack',
    goal: 'Pass the turn, then counter Runeclaw Bear.',
    puzzle: 'priority-flow-opponent-response',
  },
  {
    title: 'Multiple targets',
    goal: 'Split Arc Lightning between two creatures.',
    puzzle: 'distribution-arc-lightning',
  },
  {
    title: 'Blocking',
    goal: 'Block Juggernaut with both Centaur Coursers.',
    puzzle: 'declare-blockers',
  },
  {
    title: 'Combat damage',
    goal: 'Attack with Craw Wurm and divide its damage.',
    puzzle: 'double-block-damage-assign',
  },
  {
    title: 'Attachments',
    goal: 'Equip the enchanted Bears with Basilisk Collar.',
    puzzle: 'strong-back-equip',
  },
  {
    title: 'Exiled cards',
    goal: 'Exile Grizzly Bears with Banishing Light and find it under the enchantment.',
    puzzle: 'linked-exile-returns',
  },
  {
    title: 'Commander',
    goal: 'Bolt Arabella and return her to the command zone.',
    puzzle: 'commander-return-self-bolt',
  },
  {
    title: 'Library search',
    goal: 'Find Nightpack Ambusher with Mystical Teachings.',
    puzzle: 'mystical-teachings-grouped-search',
  },
  {
    title: 'Scry',
    goal: 'Cast Wall of Runes and put the card on the bottom.',
    puzzle: 'scry-wall-of-runes',
  },
  {
    title: 'Dungeon',
    goal: 'Cast Acererak and enter the Lost Mine.',
    puzzle: 'venture-lost-mine',
  },
  {
    title: 'Crowded board',
    goal: 'Tap creatures and artifacts to pay for waterbend.',
    puzzle: 'waterbend-ruinous-waterbending',
  },
]

export const REVIEW_PUZZLE_IDS = REVIEW_INTERACTIONS.flatMap(({ puzzle }) =>
  puzzle ? [puzzle] : [],
)
