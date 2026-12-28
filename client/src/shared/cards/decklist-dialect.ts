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

/** Closed labels for analytics, not an allowlist for what the popup can name. */
const KNOWN_HOSTS = {
  'archidekt.com': 'archidekt',
  'moxfield.com': 'moxfield',
  'mtggoldfish.com': 'mtggoldfish',
  'tappedout.net': 'tappedout',
  'scryfall.com': 'scryfall',
  'deckstats.net': 'deckstats',
  'aetherhub.com': 'aetherhub',
  'mtgtop8.com': 'mtgtop8',
  'manabox.app': 'manabox',
} as const

export type DeckLinkHost = (typeof KNOWN_HOSTS)[keyof typeof KNOWN_HOSTS] | 'other'

export type PastedDeckLink = {
  host: DeckLinkHost
  /** For local display only; never sent with the analytics label. */
  hostname: string | null
}

const SCHEME = /^https?:\/\//i
const BARE_LINK = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#]\S*)?$/i
const DOMAIN = /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/

function lineLink(line: string): PastedDeckLink | null {
  const hasScheme = SCHEME.test(line)
  if (!hasScheme && !BARE_LINK.test(line)) {
    return null
  }
  try {
    const url = new URL(hasScheme ? line : `https://${line}`)
    const hostname = url.hostname.replace(/^www\./, '').replace(/\.$/, '')
    const host =
      Object.entries(KNOWN_HOSTS).find(
        ([domain]) => hostname === domain || hostname.endsWith(`.${domain}`),
      )?.[1] ?? 'other'
    if (!hasScheme && host === 'other' && !/[/?#]/.test(line)) {
      return null
    }
    return { host, hostname: DOMAIN.test(hostname) ? hostname : null }
  } catch {
    return hasScheme ? { host: 'other', hostname: null } : null
  }
}

/** A paste only counts as links if every non-blank line is a link; the first names the site. */
export function pastedDeckLink(text: string): PastedDeckLink | null {
  const links = text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => lineLink(line.trim()))
  return links.length && links.every((link) => link != null) ? links[0]! : null
}
