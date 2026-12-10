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
/** The deck site one line links to, or null when the line is not a link. */
function lineLinkHost(line: string): DeckLinkHost | null {
  const url = URL_START.exec(line)?.[1]
  const host = (url ?? BARE_HOST.exec(line)?.[1] ?? '').toLowerCase().replace(/^www\./, '')
  const known = Object.entries(KNOWN_HOSTS).find(
    ([domain]) => host === domain || host.endsWith(`.${domain}`),
  )?.[1]
  return known ?? (url ? 'other' : null)
}

/**
 * The deck site a pasted link points to, or null when the text is not only links:
 * every non-blank line must be a URL or start with a known deck host. The first
 * line names the site.
 */
export function pastedLinkHost(text: string): DeckLinkHost | null {
  const hosts = text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => lineLinkHost(line.trim()))
  return hosts.length && hosts.every((host) => host != null) ? hosts[0]! : null
}
