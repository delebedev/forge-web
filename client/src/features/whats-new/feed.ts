export interface WhatsNewDay {
  date: string
  headline: string | null
  groups: WhatsNewGroup[]
}

/**
 * Entries from before the New and Fixed groups have one group without a name. Later ones lead
 * with "Highlights" and end with the small lines, as "More new" and "More fixed".
 */
export interface WhatsNewGroup {
  name: string | null
  bullets: string[]
}

/** Splits a day into what it shows at once and the small lines behind "Show more". */
export function foldDay({ groups }: WhatsNewDay) {
  const shown = groups.filter((group) => !group.name?.startsWith('More '))
  const small = groups
    .filter((group) => group.name?.startsWith('More '))
    .map((group) => ({ ...group, name: group.name === 'More new' ? 'New' : 'Fixed' }))
  return shown.length > 0 ? { shown, folded: small } : { shown: small, folded: [] }
}

type FeedRequest = (input: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'text'>>

const DAY_HEADING = /^## (\d{4}-\d{2}-\d{2})$/
const HEADLINE_HEADING = /^### (.+)$/
const GROUP_HEADING = /^#### (.+)$/
const BULLET = /^[-*] (.+)$/
const PROFILE_LINK = /^\[@([A-Za-z0-9-]{1,39})\]\(https:\/\/github\.com\/\1\)$/

/** The publisher adds these profile links. Other markup remains ordinary text. */
export function splitContributorCredit(bullet: string) {
  const start = bullet.lastIndexOf(' by ')
  if (start !== -1) {
    const authors = bullet
      .slice(start + 4)
      .split(', ')
      .map((link) => PROFILE_LINK.exec(link)?.[1])
    if (authors.every((author) => author !== undefined)) {
      return { text: bullet.slice(0, start), authors }
    }
  }
  return { text: bullet, authors: [] }
}

/**
 * Parse the small authored feed format. Dates are calendar dates, authored as
 * ISO headings newest first. Unknown markdown is rejected by design.
 */
export function parseWhatsNew(markdown: string): WhatsNewDay[] {
  const days: WhatsNewDay[] = []
  let current: WhatsNewDay | null = null

  for (const rawLine of markdown.replaceAll('\r\n', '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line) {
      continue
    }

    const dayMatch = DAY_HEADING.exec(line)
    if (dayMatch) {
      const date = dayMatch[1]!
      validateDate(date)
      if (days.some((day) => day.date === date)) {
        throw new Error(`Duplicate What's new date: ${date}`)
      }
      if (days.at(-1) && days.at(-1)!.date <= date) {
        throw new Error("What's new dates must be newest first")
      }
      current = { date, headline: null, groups: [] }
      days.push(current)
      continue
    }

    const headlineMatch = HEADLINE_HEADING.exec(line)
    if (headlineMatch) {
      if (!current) {
        throw new Error("What's new headline has no date")
      }
      if (current.headline) {
        throw new Error(`Duplicate What's new headline: ${current.date}`)
      }
      current.headline = headlineMatch[1]!.trim()
      continue
    }

    const groupMatch = GROUP_HEADING.exec(line)
    if (groupMatch) {
      if (!current) {
        throw new Error("What's new group has no date")
      }
      current.groups.push({ name: groupMatch[1]!.trim(), bullets: [] })
      continue
    }

    const bulletMatch = BULLET.exec(line)
    if (bulletMatch) {
      if (!current) {
        throw new Error("What's new bullet has no date")
      }
      if (current.groups.length === 0) {
        current.groups.push({ name: null, bullets: [] })
      }
      current.groups.at(-1)!.bullets.push(bulletMatch[1]!.trim())
      continue
    }

    throw new Error(`Unsupported What's new line: ${line}`)
  }

  return days
}

function validateDate(date: string): void {
  const [year, month, day] = date.split('-').map(Number)
  const parsed = new Date(Date.UTC(year!, month! - 1, day!))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month! - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error(`Invalid What's new date: ${date}`)
  }
}

export async function loadWhatsNew(request: FeedRequest = fetch): Promise<WhatsNewDay[]> {
  try {
    const response = await request('/whats-new.md', { cache: 'no-store' })
    if (!response.ok) {
      return []
    }
    return parseWhatsNew(await response.text())
  } catch {
    return []
  }
}

export function formatWhatsNewDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year!, month! - 1, day!)),
  )
}
