/**
 * Bounded descriptions of pasted text for telemetry: the decklist dialect it is
 * written in, and the deck site a pasted link points to. Neither keeps any of the text.
 */

/** Decklist dialects, in the order they are recognised. */
export const DECKLIST_DIALECTS = ['forge', 'tagged', 'arena', 'x-count', 'mtgo', 'other'] as const

export type DecklistDialect = (typeof DECKLIST_DIALECTS)[number]

const DIALECT_PATTERNS: [RegExp, DecklistDialect][] = [
  // Forge `.dck`: bracketed section headers on their own line.
  [/^\s*\[(?:metadata|deck|main|commander|sideboard)\]\s*$/im, 'forge'],
  // Category or tag markers after a card: `[Creature]`, `^Ramp^`, `*CMDR*`.
  [/^\s*\d+x?\s+\S.*\s\[[^\]]+\]|\^[^^\n]+\^|\*CMDR\*/im, 'tagged'],
  // Arena: bare section headers, or a `(SET) 123` printing after the name (a foil `*F*` may follow).
  [
    /^\s*(?:deck|sideboard|commander|companion)\s*$|\([a-z0-9]{2,6}\)\s+[\w-]+(?:\s+\*\w+\*)?\s*$/im,
    'arena',
  ],
  [/^\s*\d+x\s+\S/im, 'x-count'],
  [/^\s*\d+\s+\S/m, 'mtgo'],
]

export function decklistDialect(text: string): DecklistDialect {
  return DIALECT_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] ?? 'other'
}

/** Deck sites a pasted link is reported by; any other host is `other`. */
export const DECK_LINK_HOSTS = [
  'archidekt',
  'moxfield',
  'mtggoldfish',
  'tappedout',
  'scryfall',
  'deckstats',
  'aetherhub',
  'mtgtop8',
  'manabox',
  'other',
] as const

export type DeckLinkHost = (typeof DECK_LINK_HOSTS)[number]

const KNOWN_HOSTS: Record<string, Exclude<DeckLinkHost, 'other'>> = {
  'archidekt.com': 'archidekt',
  'moxfield.com': 'moxfield',
  'mtggoldfish.com': 'mtggoldfish',
  'tappedout.net': 'tappedout',
  'scryfall.com': 'scryfall',
  'deckstats.net': 'deckstats',
  'aetherhub.com': 'aetherhub',
  'mtgtop8.com': 'mtgtop8',
  'manabox.app': 'manabox',
}

const URL_START = /^https?:\/\/([^/\s?#]+)/i
const BARE_HOST = /^(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/?#]|$)/i
const CARD_LINE = /^\s*\d+\s*x?\s+\S/i

/**
 * The deck site a pasted link points to, or null when the text is not a link: its
 * first non-blank line is a URL or starts with a known deck host, and no line is a card.
 */
export function pastedLinkHost(text: string): DeckLinkHost | null {
  const lines = text.split('\n').filter((line) => line.trim())
  const first = lines[0]?.trim()
  if (!first || lines.some((line) => CARD_LINE.test(line))) {
    return null
  }
  const url = URL_START.exec(first)?.[1]
  const host = (url ?? BARE_HOST.exec(first)?.[1] ?? '').toLowerCase().replace(/^www\./, '')
  const known = Object.entries(KNOWN_HOSTS).find(
    ([domain]) => host === domain || host.endsWith(`.${domain}`),
  )?.[1]
  if (known) {
    return known
  }
  return url ? 'other' : null
}
