import type { MechanicHelp } from '@engine/state/gre-view-types'

// The v1 reader accepts only the explanation shapes its projector emits.
// This is also a trust boundary for files opened as historical replays.
const keywordHelp = {
  Bargain: 'You may sacrifice an artifact, enchantment, or token as you cast this spell.',
  Deathtouch: 'Any amount of damage this deals to a creature is enough to destroy it.',
  Defender: "This creature can't attack.",
  'Double Strike': 'This creature deals both first-strike and regular combat damage.',
  'First Strike': 'This creature deals combat damage before creatures without first strike.',
  Flash: 'You may cast this spell any time you could cast an instant.',
  Flying: "This creature can't be blocked except by creatures with flying or reach.",
  Haste: 'This creature can attack and {T} as soon as it comes under your control.',
  Hexproof: "This can't be the target of spells or abilities your opponents control.",
  Indestructible: 'Effects that say "destroy" don\'t destroy this.',
  Lifelink: 'Damage dealt by this creature also causes its controller to gain that much life.',
  Menace: "This creature can't be blocked except by two or more creatures.",
  Reach: 'This creature can block creatures with flying.',
  Trample:
    "This creature can deal excess combat damage to the player or planeswalker it's attacking.",
  Vigilance: "Attacking doesn't cause this creature to tap.",
} as const

const manaSymbols = /^(?:\{[0-9WUBRGCSPXYZ/]+\})+$/
const artifactGifts = {
  'Gift a Treasure': `they create a Treasure token before its other effects. It's an artifact with "{T}, Sacrifice this token: Add one mana of any color."`,
  'Gift a Food': `they create a Food token before its other effects. It's an artifact with "{2}, {T}, Sacrifice this token: You gain 3 life."`,
} as const
const giftTokens = {
  'Gift a tapped Fish': 'a tapped 1/1 blue Fish creature token',
  'Gift an Octopus': 'an 8/8 blue Octopus creature token',
} as const

/** Returns the declaration (not the reminder) that must appear on this face. */
export function readingDeclaration(item: MechanicHelp, typeLine: string): string | undefined {
  const { keyword, title, cost, description } = item
  if (keyword === 'Gift' && !cost && item.reminderAt != null) {
    const spell = /\b(?:Instant|Sorcery)\b/.test(typeLine.split('—')[0] ?? '')
    const start = 'You may promise an opponent a gift as you cast this spell. If you do, '
    if (spell && Object.hasOwn(artifactGifts, title)) {
      return description === start + artifactGifts[title as keyof typeof artifactGifts]
        ? title
        : undefined
    }
    if (!Object.hasOwn(giftTokens, title)) {
      return undefined
    }
    const token = giftTokens[title as keyof typeof giftTokens]
    const effect = spell
      ? `they create ${token} before its other effects.`
      : `when it enters, they create ${token}.`
    return description === start + effect ? title : undefined
  }
  if (keyword === 'Goad' && title === 'Goad' && !cost) {
    return description ===
      'Until your next turn, that creature attacks each combat if able and attacks a player other than you if able.'
      ? title
      : undefined
  }
  if (title === keyword && cost && manaSymbols.test(cost)) {
    if (
      keyword === 'Kicker' &&
      description === `You may pay an additional ${cost} as you cast this spell.`
    ) {
      return `${title} ${cost}`
    }
    if (keyword === 'Warp') {
      const types = typeLine.split('—')[0] ?? ''
      const subject = /\bCreature\b/.test(types)
        ? 'creature'
        : /\bEnchantment\b/.test(types)
          ? 'enchantment'
          : undefined
      return subject &&
        description ===
          `You may cast this card from your hand for its warp cost. Exile this ${subject} at the beginning of the next end step, then you may cast it from exile on a later turn.`
        ? `${title} ${cost}`
        : undefined
    }
    if (keyword === 'Ward') {
      const tail = ` becomes the target of a spell or ability an opponent controls, counter it unless that player pays ${cost}.`
      const subject =
        description.startsWith('Whenever this creature') && /\bCreature\b/.test(typeLine)
          ? 'creature'
          : 'permanent'
      return description === `Whenever this ${subject}${tail}` ? `${title} ${cost}` : undefined
    }
  }
  if (keyword === 'Protection' && !cost) {
    const color = /^Protection from (white|blue|black|red|green)$/.exec(title)?.[1]
    return color &&
      description ===
        `This creature can't be blocked, targeted, dealt damage, or enchanted by anything ${color}.`
      ? title
      : undefined
  }
  if (title === keyword && !cost && Object.hasOwn(keywordHelp, keyword)) {
    return description === keywordHelp[keyword as keyof typeof keywordHelp] ? title : undefined
  }
  return undefined
}

export function hasReadingDeclaration(
  item: MechanicHelp,
  declaration: string,
  line: string,
): boolean {
  if (item.keyword === 'Goad') {
    return /\bgoad target creature an opponent controls\.$/i.test(line)
  }
  const normalized = declaration.toLowerCase()
  return (
    line.toLowerCase() === normalized ||
    (item.cost == null &&
      line
        .split(', ')
        .every((word) =>
          Object.keys(keywordHelp).some((name) => name.toLowerCase() === word.toLowerCase()),
        ) &&
      line.split(', ').some((word) => word.toLowerCase() === normalized))
  )
}
