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
      'Play Magic: The Gathering against AI in your browser. Test your own MTG deck or play four-player Commander. Free, no account needed.',
    canonical: `${SITE_URL}/`,
  },
  commander: {
    title: `Play MTG Commander online against AI or friends | ${SITE_NAME}`,
    description:
      'Play Commander on a phone or computer. Test your deck against three AI opponents or invite friends to a private table for two to four. Free, no account needed.',
    canonical: `${SITE_URL}/commander`,
  },
  playtest: {
    title: `Playtest your MTG deck against AI | ${SITE_NAME}`,
    description:
      'Paste a Magic: The Gathering deck list and test it in a full game against AI. Play 60-card Constructed or four-player Commander. Free, no account needed.',
    canonical: `${SITE_URL}/playtest`,
  },
  about: {
    title: `Four-player Commander and MTG deck testing | ${SITE_NAME}`,
    description:
      'Play Commander against three AI opponents. Paste a decklist from Moxfield or Archidekt to playtest your deck in Forge Web.',
    canonical: `${SITE_URL}/about`,
  },
  privacy: {
    title: `Privacy | ${SITE_NAME}`,
    description:
      'What Forge Web keeps about your games, your visits and your account, and how to have it deleted.',
    canonical: `${SITE_URL}/privacy`,
  },
  changelog: {
    title: `Changelog | ${SITE_NAME}`,
    description:
      'Every Forge Web update by date: new ways to play Magic in your browser, cards that now work as printed, and fixes to the board and prompts.',
    canonical: `${SITE_URL}/changelog`,
  },
  puzzles: {
    title: `Daily Magic puzzles | ${SITE_NAME}`,
    description:
      'Solve today’s Magic puzzle or practise with short playable positions in your browser.',
    canonical: `${SITE_URL}/puzzles`,
  },
  challenges: {
    title: `Development challenges | ${SITE_NAME}`,
    description: 'Open a pinned puzzle on the development board.',
    robots: NOINDEX_ROBOTS,
  },
  login: {
    title: `Sign in | ${SITE_NAME}`,
    description:
      'Sign in with a code sent to your email to save decks and keep your draft and sealed runs.',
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
    title: `Decks | ${SITE_NAME}`,
    description: 'Browse ready-made decks, or sign in to build and save your own.',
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
    description: 'Nothing lives at this address. Go back to Forge Web to play.',
    robots: NOINDEX_ROBOTS,
  },
}

export const PUBLIC_META: Record<string, PageMeta> = Object.fromEntries(
  [
    ROUTE_META['landing']!,
    ROUTE_META['commander']!,
    ROUTE_META['playtest']!,
    ROUTE_META['about']!,
    ROUTE_META['puzzles']!,
    ROUTE_META['privacy']!,
    ROUTE_META['changelog']!,
  ].map((meta) => [new URL(meta.canonical!).pathname, meta]),
)

type PuzzlePreview = { name: string; mission: string }

// The edge only uses a complete fragment, even if the upstream stalls after its headers.
export const PUZZLE_HEAD_COMPLETE = '<!--forge-puzzle-head-complete-->'

export function pageMeta(routeName: string, puzzle?: PuzzlePreview): PageMeta {
  if (routeName === 'browser-challenge') {
    return {
      title: `${puzzle?.name ?? 'Puzzle'} | ${SITE_NAME}`,
      description: puzzle
        ? `${puzzle.mission}. A short puzzle you play in your browser.`
        : 'A short Magic: The Gathering puzzle you play in your browser.',
      robots: NOINDEX_ROBOTS,
    }
  }
  // Unlisted routes, including dev and parked modes, must not inherit public metadata.
  if (['friends', 'table', 'position'].includes(routeName)) {
    return ROUTE_META['private']!
  }
  return ROUTE_META[routeName] ?? ROUTE_META['not-found']!
}

function titleAndDescriptionTags({ title, description }: PageMeta) {
  return {
    description,
    'og:title': title,
    'og:description': description,
    'twitter:title': title,
    'twitter:description': description,
  }
}

function fixedMetaTags(meta: PageMeta) {
  return {
    robots: meta.robots ?? INDEX_ROBOTS,
    'og:type': 'website',
    'og:site_name': SITE_NAME,
    ...(meta.canonical ? { 'og:url': meta.canonical } : {}),
    'og:image': OG_IMAGE,
    'og:image:alt': OG_IMAGE_ALT,
    'og:image:width': '1730',
    'og:image:height': '909',
    'og:locale': 'en_US',
    'twitter:card': 'summary_large_image',
    'twitter:image': OG_IMAGE,
    'twitter:image:alt': OG_IMAGE_ALT,
  }
}

export function metaTags(meta: PageMeta): Record<string, string> {
  return { ...titleAndDescriptionTags(meta), ...fixedMetaTags(meta) }
}

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  )
}

function renderMetaTags(tags: Record<string, string>): string[] {
  return Object.entries(tags).map(
    ([name, content]) =>
      `<meta ${name.startsWith('og:') ? 'property' : 'name'}="${name}" content="${escapeHtml(content)}" />`,
  )
}

function renderTitleAndDescription(meta: PageMeta): string {
  return [
    `<title>${escapeHtml(meta.title)}</title>`,
    ...renderMetaTags(titleAndDescriptionTags(meta)),
  ].join('\n    ')
}

export function renderPuzzlePreview(puzzle: PuzzlePreview): string {
  return renderTitleAndDescription(pageMeta('browser-challenge', puzzle)) + PUZZLE_HEAD_COMPLETE
}

export function renderHead(
  meta: PageMeta,
  wrapTitleAndDescription = (html: string) => html,
): string {
  return [
    wrapTitleAndDescription(renderTitleAndDescription(meta)),
    ...renderMetaTags(fixedMetaTags(meta)),
    ...(meta.canonical ? [`<link rel="canonical" href="${escapeHtml(meta.canonical)}" />`] : []),
  ].join('\n    ')
}

/** Update the same tags emitted in the initial HTML, without duplicate canonicals. */
export function updateHead(routeName: string, puzzle?: PuzzlePreview): void {
  const meta = pageMeta(routeName, puzzle)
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
