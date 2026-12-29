import { describe, expect, it } from 'bun:test'
import {
  foldDay,
  formatWhatsNewDate,
  loadWhatsNew,
  parseWhatsNew,
  splitContributorCredit,
} from './feed'

describe("What's new feed", () => {
  it('loads the production publication without browser caching', async () => {
    const requests: RequestInit[] = []
    const days = await loadWhatsNew(async (_input, init) => {
      requests.push(init ?? {})
      return new Response('## 2026-09-09\n\n### Headline\n\n- One')
    })

    expect(days).toEqual([
      { date: '2026-09-09', headline: 'Headline', groups: [{ name: null, bullets: ['One'] }] },
    ])
    expect(requests).toEqual([{ cache: 'no-store' }])
    expect(formatWhatsNewDate(days[0]!.date)).not.toContain('2026')
  })

  it('leaves the feed empty when production content is unavailable or invalid', async () => {
    expect(await loadWhatsNew(async () => new Response('', { status: 404 }))).toEqual([])
    expect(await loadWhatsNew(async () => new Response('not a feed'))).toEqual([])
  })

  it('accepts the deliberately limited date, headline and bullet format', () => {
    expect(parseWhatsNew('## 2026-09-06\n\n### Headline\n\n- One\n* Two')).toEqual([
      {
        date: '2026-09-06',
        headline: 'Headline',
        groups: [{ name: null, bullets: ['One', 'Two'] }],
      },
    ])
  })

  it('keeps the groups of a day, with or without a headline', () => {
    expect(
      parseWhatsNew(
        '## 2026-12-24\n\n#### New\n\n- One\n- Two\n\n#### Fixed\n\n- **Ponder**: three',
      ),
    ).toEqual([
      {
        date: '2026-12-24',
        headline: null,
        groups: [
          { name: 'New', bullets: ['One', 'Two'] },
          { name: 'Fixed', bullets: ['**Ponder**: three'] },
        ],
      },
    ])
    expect(() => parseWhatsNew('#### New\n- One')).toThrow('no date')
  })

  it('folds the small lines, and shows a day from before the sizes whole', () => {
    const fold = (body: string) => foldDay(parseWhatsNew(`## 2026-12-30\n${body}`)[0]!)
    const sized = fold('#### Highlights\n- One\n#### Fixed\n- Two\n#### More fixed\n- Three')
    expect(sized.shown.map((group) => group.name)).toEqual(['Highlights', 'Fixed'])
    expect(sized.folded).toEqual([{ name: 'Fixed', bullets: ['Three'] }])
    expect(fold('#### New\n- One\n#### Fixed\n- Two').folded).toEqual([])
    expect(fold('- One').shown).toEqual([{ name: null, bullets: ['One'] }])
    // A day of small lines alone has nothing to stand in front of them.
    expect(fold('#### More new\n- One')).toEqual({
      shown: [{ name: 'New', bullets: ['One'] }],
      folded: [],
    })
  })

  it('rejects invalid, duplicated, or out-of-order publication dates', () => {
    expect(() => parseWhatsNew('## 2026-02-30\n- Bad')).toThrow('Invalid')
    expect(() => parseWhatsNew('## 2026-09-06\n- One\n\n## 2026-09-06\n- Again')).toThrow(
      'Duplicate',
    )
    expect(() => parseWhatsNew('## 2026-09-05\n- Old\n\n## 2026-09-06\n- New')).toThrow(
      'newest first',
    )
  })

  it('rejects unsupported markdown instead of treating it as player copy', () => {
    expect(() => parseWhatsNew('## 2026-09-06\n\nA paragraph')).toThrow('Unsupported')
  })

  it('recognizes only the publisher’s trailing GitHub profile links', () => {
    const text = '**Ponder**: drawing by itself worked'
    expect(
      splitContributorCredit(
        `${text} by [@frshbeetz](https://github.com/frshbeetz), [@outside-two](https://github.com/outside-two)`,
      ),
    ).toEqual({ text, authors: ['frshbeetz', 'outside-two'] })
    for (const line of [
      text,
      `${text} by [@alice](https://github.com/bob)`,
      `${text} by [@alice](javascript:alert(1))`,
      `${text} by [@alice](https://github.com/alice) then another change`,
    ]) {
      expect(splitContributorCredit(line)).toEqual({ text: line, authors: [] })
    }
  })
})
