import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { metaTags, pageMeta, PUBLIC_META, PUZZLE_HEAD_COMPLETE, renderPuzzlePreview } from './seo'
import { initialPageMeta, nginxRoutes, renderHtml, sitemap, STATIC_META } from '../../tools/seo'
import { CHANGELOG_FOCUS } from '../features/changelog/ChangelogPage'

test('public HTML and sitemap agree on canonical URLs without stale metadata', () => {
  const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  const home = renderHtml(template, pageMeta('landing'))
  const about = renderHtml(home, pageMeta('about'))
  const commander = renderHtml(home, initialPageMeta('/commander'))
  const playtest = renderHtml(home, initialPageMeta('/playtest'))
  expect(playtest).toContain('<h1>Playtest your MTG deck</h1>')
  expect(playtest).toContain('Export as text from Moxfield or Archidekt')
  expect(playtest).toContain('<link rel="canonical" href="https://forgeweb.app/playtest"')
  expect(sitemap()).toContain('<loc>https://forgeweb.app/playtest</loc>')
  expect(about).toContain('href="/playtest"')
  expect(home).toContain('href="/commander"')
  expect(commander).toContain('<h1>Play Commander online</h1>')
  expect(commander).toContain('href="/play/game?players=4"')
  expect(commander).toContain('<link rel="canonical" href="https://forgeweb.app/commander"')
  expect(commander).not.toContain(pageMeta('landing').title)
  expect(sitemap()).toContain('<loc>https://forgeweb.app/commander</loc>')
  expect(about).toContain('<h2 id="commander" tabindex="-1">Four-player Commander</h2>')
  expect(about).toContain('href="/play/game"')
  expect(about).toContain('href="https://moxfield.com/"')
  expect(about).toContain('href="https://archidekt.com/"')
  expect(about).not.toContain('<iframe')
  expect(about.match(/<title>/g)).toHaveLength(1)
  expect(about.match(/rel="canonical"/g)).toHaveLength(1)
  expect(about).toContain('<link rel="canonical" href="https://forgeweb.app/about"')
  expect(about).not.toContain(pageMeta('landing').title)
  const urls = [...sitemap().matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1])
  expect(urls).toEqual(Object.values(PUBLIC_META).map((meta) => meta.canonical!))
  expect(sitemap()).not.toContain('lastmod')
  expect(sitemap()).not.toContain('/challenges')
  expect(about).not.toContain('/challenges')
  expect(about).not.toContain('Arena card catalog')
  expect(pageMeta('decks').description).not.toContain('Arena card catalog')
})

test('challenge links use the generic noindex shell and an internal preview lookup', () => {
  expect(initialPageMeta('/challenge/bolt-at-three-v1')).toEqual(pageMeta('browser-challenge'))
  expect(initialPageMeta('/challenge/unknown-puzzle')).toEqual(pageMeta('browser-challenge'))
  const routes = nginxRoutes()
  expect(routes).toContain('try_files /challenge.html =404;')
  expect(routes).toContain('proxy_read_timeout 250ms;')
  expect(routes).toContain(
    'proxy_pass http://$forge_server:8080/internal/puzzle-preview/$preview_id;',
  )
})

test('a complete puzzle preview contains only escaped title and description tags', () => {
  const preview = renderPuzzlePreview({ name: 'A < B', mission: 'Win with "A & B"' })
  const title = 'A &lt; B | Forge Web'
  const description = 'Win with &quot;A &amp; B&quot;. A short puzzle you play in your browser.'
  expect(preview).toBe(
    [
      `<title>${title}</title>`,
      `<meta name="description" content="${description}" />`,
      `<meta property="og:title" content="${title}" />`,
      `<meta property="og:description" content="${description}" />`,
      `<meta name="twitter:title" content="${title}" />`,
      `<meta name="twitter:description" content="${description}" />${PUZZLE_HEAD_COMPLETE}`,
    ].join('\n    '),
  )
})

test('challenge and utility routes are noindex', () => {
  for (const name of [
    'challenges',
    'browser-challenge',
    'login',
    'decks',
    'game',
    'match',
    'friends',
    'table',
    'dev',
    'limited',
    'puzzle',
    'replay',
    'not-found',
  ]) {
    expect(pageMeta(name).robots).toContain('noindex')
    expect(pageMeta(name).canonical).toBeUndefined()
  }
})

test('HTML escapes metadata and private pages remove public canonicals', () => {
  const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  const publicHtml = renderHtml(template, pageMeta('landing'))
  const html = renderHtml(publicHtml, {
    ...pageMeta('login'),
    title: '<script>alert("x")</script>',
  })
  expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
  expect(html).not.toContain('<script>alert(')
  expect(html).not.toContain('rel="canonical"')
  expect(html).not.toContain('property="og:url"')
})

test('valid initial routes never flash a not-found page before JavaScript mounts', () => {
  for (const path of [
    '/',
    '/index.html',
    '/about/',
    '/about.html',
    '/commander',
    '/playtest',
    '/login',
    '/changelog',
    '/play/game',
    '/play/limited',
    '/decks',
    '/decks/my-deck',
    '/match/constructed',
    '/play/friends',
    '/play/table',
  ]) {
    const meta = initialPageMeta(path)
    expect(meta).not.toBe(pageMeta('not-found'))
    const html = renderHtml('<!-- seo:content --><!-- /seo:content -->', meta)
    expect(html).not.toContain('Page not found')
    expect(html).toContain('public-static')
  }
  expect(initialPageMeta('/index.html')).toBe(pageMeta('landing'))
  expect(initialPageMeta('/play/limited').title).toBe('Draft and sealed | Forge Web')
  expect(pageMeta('limited').title).toBe('Draft and sealed | Forge Web')
  for (const path of [
    '/missing',
    '/roadmap',
    '/dev/board',
    '/challenges',
    '/play/friend',
    '/play/replay',
    '/toString',
  ]) {
    expect(initialPageMeta(path)).toBe(pageMeta('not-found'))
  }
})

test('built pages keep the introduction for crawlers and carry no skip link', () => {
  const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  const html = renderHtml(template, pageMeta('game'))
  expect(html).toContain('<div class="public-theme public-static">')
  expect(html).toContain('<h1>New game</h1>')
  expect(html).not.toContain('Skip to content')
})

test('the changelog page leaves its entries to the web server and names a fallback', () => {
  const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  const html = renderHtml(template, initialPageMeta('/changelog'))
  expect(html).toContain('<h1>Changelog</h1>')
  expect(html).toContain(CHANGELOG_FOCUS)
  expect(html).toContain('<!--# include virtual="/changelog-entries.html"')
  expect(html).toContain('GitHub releases')
  expect(renderHtml(template, pageMeta('about'))).not.toContain('<!--#')
  const routes = nginxRoutes()
  expect(routes.startsWith('absolute_redirect off;\n')).toBe(true)
  expect(routes.match(/^absolute_redirect off;$/gm)).toHaveLength(1)
  expect(routes).toContain('location = /changelog { ssi on;')
  expect(routes).toContain('location ~ ^/watch(/|$) { return 308 /; }')
  expect(routes).toContain(
    'location ~ ^/roadmap(?:/?|\\.html)$ { return 308 /changelog$is_args$args; }',
  )
  expect(routes).toContain('location = /changelog-entries.html { internal;')
  expect(sitemap()).not.toContain('/roadmap')
})

test('text a visitor can read never says "against AI"', () => {
  const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  for (const meta of [
    ...Object.values(STATIC_META),
    pageMeta('private'),
    pageMeta('not-found'),
    pageMeta('match'),
    pageMeta('browser-challenge'),
  ]) {
    const body = renderHtml(template, meta).split('<body>')[1]!
    expect(body.toLowerCase()).not.toContain('against ai')
    expect(meta.title).not.toContain('—')
    expect(meta.title.length).toBeLessThanOrEqual(60)
    expect(meta.description.length).toBeLessThanOrEqual(160)
  }
})

test('social preview metadata matches the published PNG', () => {
  const png = readFileSync(new URL('../../public/og-image.png', import.meta.url))
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const tags = metaTags(pageMeta('landing'))
  expect(tags['og:image:width']).toBe(String(png.readUInt32BE(16)))
  expect(tags['og:image:height']).toBe(String(png.readUInt32BE(20)))
  expect(tags['og:image:alt']).toContain('abstract card backs')
  expect(tags['twitter:image:alt']).toBe(tags['og:image:alt'])
})
