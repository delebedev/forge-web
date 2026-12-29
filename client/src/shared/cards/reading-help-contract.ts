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

/** Reminders that say the same on every card, by printed title. */
const fixedReminders: Record<string, string> = {
  Changeling: 'This card is every creature type.',
  'Choose a Background': 'You can have a Background as a second commander.',
  Convoke:
    "Your creatures can help cast this spell. Each creature you tap while casting this spell pays for {1} or one mana of that creature's color.",
  Evolve:
    'Whenever a creature you control enters, if that creature has greater power or toughness than this creature, put a +1/+1 counter on this creature.',
  Exalted:
    'Whenever a creature you control attacks alone, that creature gets +1/+1 until end of turn.',
  'For Mirrodin!':
    'When this Equipment enters, create a 2/2 red Rebel creature token, then attach this to it.',
  Increment:
    "Whenever you cast a spell, if the amount of mana you spent is greater than this creature's power or toughness, put a +1/+1 counter on this creature.",
  Infect:
    'This creature deals damage to creatures in the form of -1/-1 counters and to players in the form of poison counters.',
  Lifelink: 'Damage dealt by this creature also causes you to gain that much life.',
  'Living weapon':
    'When this Equipment enters, create a 0/0 black Phyrexian Germ creature token, then attach this to it.',
  Melee:
    'Whenever this creature attacks, it gets +1/+1 until end of turn for each opponent you attacked this combat.',
  Paradigm:
    'Then exile this spell. After you first resolve a spell with this name, you may cast a copy of it from exile without paying its mana cost at the beginning of each of your first main phases.',
  Partner: 'You can have two commanders if both have partner.',
  Prowess: 'Whenever you cast a noncreature spell, this creature gets +1/+1 until end of turn.',
  Rebound:
    'If you cast this spell from your hand, exile it as it resolves. At the beginning of your next upkeep, you may cast this card from exile without paying its mana cost.',
  Skulk: "This creature can't be blocked by creatures with greater power.",
  Soulbond:
    'You may pair this creature with another unpaired creature when either enters. They remain paired for as long as you control both of them.',
  'Start your engines!':
    'If you have no speed, it starts at 1. It increases once on each of your turns when an opponent loses life. Max speed is 4.',
  Storied:
    'If you control three or more artifacts, legendaries, and/or Sagas, you have an enduring story for the rest of the game.',
}
const fixedMeanings = new Set(
  [...Object.keys(keywordHelp), ...Object.keys(fixedReminders)].map((title) => title.toLowerCase()),
)

/** A keyword without parameters means the same however a card or a grant words it. */
export function hasFixedMeaning({ title, cost }: MechanicHelp): boolean {
  return !cost && fixedMeanings.has(title.toLowerCase())
}

const cumulativeUpkeep =
  'At the beginning of your upkeep, put an age counter on this permanent, then sacrifice it unless you pay its upkeep cost for each age counter on it.'
/** Reminders of a keyword with a mana cost, by printed title. */
const costReminders: Record<string, (cost: string) => string> = {
  'Cumulative upkeep': () => cumulativeUpkeep,
  Cycling: (cost) => `${cost}, Discard this card: Draw a card.`,
  Encore: (cost) =>
    `${cost}, Exile this card from your graveyard: For each opponent, create a token copy that attacks that opponent this turn if able. They gain haste. Sacrifice them at the beginning of the next end step. Activate only as a sorcery.`,
  Equip: (cost) => `${cost}: Attach to target creature you control. Equip only as a sorcery.`,
  Flashback: () =>
    'You may cast this card from your graveyard for its flashback cost. Then exile it.',
  Offspring: (cost) =>
    `You may pay an additional ${cost} as you cast this spell. If you do, when this creature enters, create a 1/1 token copy of it.`,
  Overload: () =>
    'You may cast this spell for its overload cost. If you do, change "target" in its text to "each."',
  Reconfigure: (cost) =>
    `${cost}: Attach to target creature you control; or unattach from a creature. Reconfigure only as a sorcery. While attached, this isn't a creature.`,
}
const numerals = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
/** Reminders of a keyword with a number, by the keyword in the title. */
const amountReminders: Record<string, (count: string, digits: string, subject: string) => string> =
  {
    Dredge: (count) =>
      `If you would draw a card, you may mill ${count} cards instead. If you do, return this card from your graveyard to your hand.`,
    Fading: (count, _, subject) =>
      `This ${subject} enters with ${count} fade counters on it. At the beginning of your upkeep, remove a fade counter from it. If you can't, sacrifice it.`,
    Hideaway: (count, _, subject) =>
      `When this ${subject} enters, look at the top ${count} cards of your library, exile one face down, then put the rest on the bottom in a random order.`,
    Saddle: (_, digits) =>
      `Tap any number of other creatures you control with total power ${digits} or more: This Mount becomes saddled until end of turn. Saddle only as a sorcery.`,
    Vanishing: (count, _, subject) =>
      `This ${subject} enters with ${count} time counters on it. At the beginning of your upkeep, remove a time counter from it. When the last is removed, sacrifice it.`,
  }
const stationReminder =
  /^Tap another creature you control: Put charge counters equal to its power on this (Spacecraft|Planet)\. Station only as a sorcery\.(?: It's an artifact creature at \d+\+\.)?$/

/** The declaration of a reminder that stands alone on its line, when the explanation fits its title. */
function standaloneDeclaration(item: MechanicHelp, typeLine: string): string | undefined {
  const { title, cost, description } = item
  if (cost) {
    if (!manaSymbols.test(cost)) {
      return undefined
    }
    const landType = /^(Plains|Island|Swamp|Mountain|Forest)cycling$/.exec(title)?.[1]
    const expected = landType
      ? `${cost}, Discard this card: Search your library for ${landType === 'Island' ? 'an' : 'a'} ${landType} card, reveal it, put it into your hand, then shuffle.`
      : Object.hasOwn(costReminders, title) && costReminders[title]?.(cost)
    return description === expected ? `${title} ${cost}` : undefined
  }
  if (Object.hasOwn(fixedReminders, title)) {
    return description === fixedReminders[title] ? title : undefined
  }
  if (title === 'Station') {
    const subject = stationReminder.exec(description)?.[1]
    return subject && typeLine.includes(subject) ? title : undefined
  }
  const [, keyword = '', digits = ''] = /^([A-Z][a-z]+) (\d+)$/.exec(title) ?? []
  const count = numerals[Number(digits) - 2]
  if (count && Object.hasOwn(amountReminders, keyword)) {
    const subject = /\b(?:Creature|Enchantment|Artifact)\b/.exec(
      typeLine.includes('Creature') ? 'Creature' : typeLine,
    )?.[0]
    return description === amountReminders[keyword]?.(count, digits, subject?.toLowerCase() ?? '')
      ? title
      : undefined
  }
  const partner = /^Partner with (.+)$/.exec(title)?.[1]
  if (partner) {
    const name =
      /^When this creature enters, target player may put (.+) into their hand from their library, then shuffle\.$/.exec(
        description,
      )?.[1]
    return name && partner.startsWith(name) ? title : undefined
  }
  const payment = /^Buyback—Sacrifice (.+)$/.exec(title)?.[1]
  if (payment) {
    return description ===
      `You may sacrifice ${payment} in addition to any other costs as you cast this spell. If you do, put this card into your hand as it resolves.`
      ? `${title}.`
      : undefined
  }
  return /^Cumulative upkeep—Pay \d+ life$/.test(title) && description === cumulativeUpkeep
    ? `${title}.`
    : undefined
}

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
  if (
    title === keyword &&
    !cost &&
    Object.hasOwn(keywordHelp, keyword) &&
    description === keywordHelp[keyword as keyof typeof keywordHelp]
  ) {
    return title
  }
  return item.reminderAt == null ? undefined : standaloneDeclaration(item, typeLine)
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
