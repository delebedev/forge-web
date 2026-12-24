import { browserChallenge } from '../features/challenges/browser-challenges'
import { CURATED_REPLAYS, curatedReplay } from '../features/replay/curated-replays'

export const SITE_NAME = 'Forge Web'
export const SITE_URL = 'https://forgeweb.app'
export const INDEX_ROBOTS = 'index, follow, max-image-preview:large'
export const NOINDEX_ROBOTS = 'noindex, follow'
const OG_IMAGE = `${SITE_URL}/og-image.png`
const OG_IMAGE_ALT = 'The Forge Web mark beside abstract card backs on a dark table'

export interface PageMeta {
  title: string
  description: string
  canonical?: string
  robots?: string
}

/** Shared by the static build and client-side navigation. */
export const ROUTE_META: Record<string, PageMeta> = {
  landing: {
    // Search titles may say "against AI"; text shown on a page does not.
    title: `Play Magic: The Gathering against AI | ${SITE_NAME}`,
    description:
      'Play Standard or Commander free in your browser. Face one computer opponent, or play four-player Commander against three on desktop. You can also watch a game.',
    canonical: `${SITE_URL}/`,
  },
  about: {
    title: `About ${SITE_NAME} | Magic: The Gathering in your browser`,
    description:
      'Learn how Forge Web uses the open-source Forge rules engine to run Magic games in your browser, from a Standard duel to four-player Commander on desktop.',
    canonical: `${SITE_URL}/about`,
  },
  watch: {
    title: `Watch a game | ${SITE_NAME}`,
    description:
      'Three complete Magic: The Gathering games, from opening hands to the last turn. Read any card as you watch.',
    canonical: `${SITE_URL}/watch`,
  },
  roadmap: {
    title: `Roadmap | ${SITE_NAME}`,
    description:
      'What we’re building now, what we might build next, and what shipped. Sign in to vote.',
    canonical: `${SITE_URL}/roadmap`,
  },
  changelog: {
    title: `Changelog | ${SITE_NAME}`,
    description:
      'Every Forge Web update by date: new ways to play Magic in your browser, cards that now work as printed, and fixes to the board and prompts.',
    canonical: `${SITE_URL}/changelog`,
  },
  challenges: {
    title: `Development challenges | ${SITE_NAME}`,
    description: 'Open a pinned puzzle on the development board.',
    robots: NOINDEX_ROBOTS,
  },
  login: {
    title: `Sign in | ${SITE_NAME}`,
    description:
      'Sign in with a code sent to your email to save decks, draft and vote on the roadmap.',
    robots: NOINDEX_ROBOTS,
  },
  game: {
    title: `New game | ${SITE_NAME}`,
    description: 'Pick a Standard or Commander deck and start a game.',
    robots: NOINDEX_ROBOTS,
  },
  limited: {
    title: `Draft and sealed | ${SITE_NAME}`,
    description: 'Open packs, build a 40-card deck and play it.',
    robots: NOINDEX_ROBOTS,
  },
  decks: {
    title: `Your decks | ${SITE_NAME}`,
    description: 'Paste a decklist, then edit it and save it to your account.',
    robots: NOINDEX_ROBOTS,
  },
  match: {
    title: `Game in progress | ${SITE_NAME}`,
    description: 'Your current Magic: The Gathering game.',
    robots: NOINDEX_ROBOTS,
  },
  private: {
    title: SITE_NAME,
    description: 'Sign in to see your decks and games.',
    robots: NOINDEX_ROBOTS,
  },
  'not-found': {
    title: `Page not found | ${SITE_NAME}`,
    description: 'Nothing lives at this address. Go back to Forge Web to play or watch a game.',
    robots: NOINDEX_ROBOTS,
  },
}

export const PUBLIC_META: Record<string, PageMeta> = Object.fromEntries([
  ...[
    ROUTE_META['landing']!,
    ROUTE_META['about']!,
    ROUTE_META['roadmap']!,
    ROUTE_META['changelog']!,
    ROUTE_META['watch']!,
  ].map((meta) => [new URL(meta.canonical!).pathname, meta]),
  ...CURATED_REPLAYS.map((sample) => [
    `/watch/${sample.id}`,
    {
      title: `${sample.title} | ${SITE_NAME}`,
      description: sample.description,
      canonical: `${SITE_URL}/watch/${sample.id}`,
    },
  ]),
])

export function pageMeta(routeName: string, params: Record<string, string> = {}): PageMeta {
  if (routeName === 'watch' && params['replayId']) {
    return curatedReplay(params['replayId'])
      ? PUBLIC_META[`/watch/${params['replayId']}`]!
      : ROUTE_META['not-found']!
  }
  if (routeName === 'browser-challenge') {
    const challenge = browserChallenge(params['challengeId'] ?? '')
    if (challenge) {
      return {
        title: `${challenge.name} | ${SITE_NAME}`,
        description: `${challenge.objective} A short puzzle you play in your browser.`,
        robots: NOINDEX_ROBOTS,
      }
    }
    return {
      title: `Puzzle | ${SITE_NAME}`,
      description: 'A short Magic: The Gathering puzzle you play in your browser.',
      robots: NOINDEX_ROBOTS,
    }
  }
  // Unlisted routes, including dev and parked modes, must not inherit public metadata.
  if (['friends', 'friend', 'table'].includes(routeName)) {
    return ROUTE_META['private']!
  }
  return ROUTE_META[routeName] ?? ROUTE_META['not-found']!
}

export function metaTags(meta: PageMeta): Record<string, string> {
  return {
    description: meta.description,
    robots: meta.robots ?? INDEX_ROBOTS,
    'og:title': meta.title,
    'og:description': meta.description,
    'og:type': 'website',
    'og:site_name': SITE_NAME,
    ...(meta.canonical ? { 'og:url': meta.canonical } : {}),
    'og:image': OG_IMAGE,
    'og:image:alt': OG_IMAGE_ALT,
    'og:image:width': '1730',
    'og:image:height': '909',
    'og:locale': 'en_US',
    'twitter:card': 'summary_large_image',
    'twitter:title': meta.title,
    'twitter:description': meta.description,
    'twitter:image': OG_IMAGE,
    'twitter:image:alt': OG_IMAGE_ALT,
  }
}

/** Update the same tags emitted in the initial HTML, without duplicate canonicals. */
export function updateHead(routeName: string, params: Record<string, string> = {}): void {
  const meta = pageMeta(routeName, params)
  document.title = meta.title
  for (const [name, content] of Object.entries(metaTags(meta))) {
    const attribute = name.startsWith('og:') ? 'property' : 'name'
    let el = document.querySelector<HTMLMetaElement>(`meta[${attribute}="${name}"]`)
    if (!el) {
      el = document.createElement('meta')
      el.setAttribute(attribute, name)
      document.head.appendChild(el)
    }
    el.content = content
  }
  let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (meta.canonical) {
    if (!canonical) {
      canonical = document.createElement('link')
      canonical.rel = 'canonical'
      document.head.appendChild(canonical)
    }
    canonical.href = meta.canonical
  } else {
    canonical?.remove()
    document.querySelector('meta[property="og:url"]')?.remove()
  }
}
