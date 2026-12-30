type ConstructedDeck = { name: string; colors: string[]; cover: string; description: string }

export const constructedDeckInfo: ConstructedDeck[] = [
  {
    name: 'Boros Burn',
    colors: ['R', 'W'],
    cover: 'Goblin Guide',
    description: 'Haste and burn win the race.',
  },
  {
    name: 'Human Battalion',
    colors: ['W', 'U'],
    cover: "Thalia's Lieutenant",
    description: 'Humans grow the whole team.',
  },
  {
    name: 'Temur Energy',
    colors: ['U', 'B', 'R', 'G'],
    cover: 'Bristling Hydra',
    description: 'Bank energy, build threats.',
  },
  {
    name: 'Gruul Devotion',
    colors: ['G', 'R'],
    cover: 'Dragonlord Atarka',
    description: 'Ramp into hydras and dragons.',
  },
  {
    name: 'Elven Rally',
    colors: ['G'],
    cover: 'Ezuri, Renegade Leader',
    description: 'Mana Elves become an army.',
  },
  {
    name: 'Merfolk School',
    colors: ['U', 'G'],
    cover: 'Merfolk Trickster',
    description: 'Tap blockers and swim past.',
  },
  {
    name: 'Zombie Horde',
    colors: ['B'],
    cover: 'Relentless Dead',
    description: 'Trade, recur, overwhelm.',
  },
  {
    name: 'Orzhov Vampires',
    colors: ['W', 'B'],
    cover: 'Sorin, Imperious Bloodlord',
    description: 'Drain life with a growing clan.',
  },
  {
    name: 'Classic Jund',
    colors: ['B', 'R', 'G'],
    cover: 'Tarmogoyf',
    description: 'Trade cards, land a finisher.',
  },
  {
    name: 'Izzet Ensoul',
    colors: ['U', 'R'],
    cover: 'Ensoul Artifact',
    description: 'Turn artifacts into attackers.',
  },
  {
    name: 'Zur Domain',
    colors: ['W', 'U', 'B', 'G'],
    cover: 'Zur, Eternal Schemer',
    description: 'Ramp, sweep, animate enchantments.',
  },
]
