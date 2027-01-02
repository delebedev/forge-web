import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ROUTES } from '../../app/routes'

const source = readFileSync(new URL('../../../public/analytics-filter.js', import.meta.url), 'utf8')
const document = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8')

function filter(
  hostname = 'forgeweb.app',
  smoke = false,
  deniedStorage = false,
  forgeWebSkippedLanding = false,
  launch = { mode: 'browser', appleStandalone: false },
  pathname = '/',
) {
  const window = {
    forgeWebSkippedLanding,
    navigator: { standalone: launch.appleStandalone },
    matchMedia: (query: string) => ({ matches: query.includes(`(display-mode: ${launch.mode})`) }),
    location: { pathname, hostname, origin: `https://${hostname}` },
    sessionStorage: {
      getItem: () => {
        if (deniedStorage) {
          throw new Error('denied')
        }
        return String(smoke)
      },
    },
    forgeWebBeforeAnalytics: (
      _type: string,
      _payload: Record<string, unknown>,
    ): false | Record<string, unknown> => false,
  }
  runInNewContext(source, { window, URL })
  return (payload: Record<string, unknown>, type = 'event') =>
    window.forgeWebBeforeAnalytics(type, payload)
}

describe('production analytics filter', () => {
  it('opts the existing tracker into performance without eagerly loading replay', () => {
    expect(document).toContain('src="/analytics-filter.js?v=22"')
    expect(document).toContain('src="https://a.forgeweb.app/script.js?v=3.3.1"')
    expect(document).toContain('data-performance="true"')
    expect(document).not.toContain('src="https://a.forgeweb.app/recorder.js?v=3.3.1"')
  })

  it('counts usage, performance and the player’s own game in a table document, without the invite', () => {
    for (const path of ['/play/friends', '/play/table']) {
      const track = filter('forgeweb.app', false, false, false, undefined, path)
      const view = track({
        url: `${path}?as=2#invite`,
        title: 'invite',
        referrer: `https://forgeweb.app${path}#invite`,
      })
      expect(view).toMatchObject({ url: path, title: `Forge Web ${path}` })
      expect(JSON.stringify(view)).not.toContain('invite')
      expect(track({ url: '/decks' })).toMatchObject({ url: '/decks' })

      const table = { data: { table_role: 'guest' } }
      expect(track({ url: '/decks', name: 'deck-paste' })).toMatchObject({ name: 'deck-paste' })
      for (const name of ['game-start', 'game-first-action', 'game-complete']) {
        const game = track({ url: `${path}#invite`, name, ...table })
        expect(game).toMatchObject({ url: path, name, data: { table_role: 'guest' } })
        expect(JSON.stringify(game)).not.toContain('invite')
      }
      for (const type of ['identify', 'performance']) {
        expect(track({ url: path + '?as=2#invite' }, type)).toMatchObject({ url: path })
      }
    }
  })

  it('leaves turn 10 with its attempt alone, on every page, and still tags a release check', () => {
    const turnTen = { url: '/play/game', name: 'turn-10', data: { attempt_id: 'a' } }
    for (const path of ['/play/game', '/play/table']) {
      const track = filter('forgeweb.app', false, false, false, undefined, path)
      expect(track(turnTen)).toMatchObject({ tag: 'production' })
      expect((track(turnTen) as { data: unknown }).data).toEqual({ attempt_id: 'a' })
    }
    expect(filter('forgeweb.app', true)(turnTen)).toMatchObject({ tag: 'smoke' })
    const position = filter('forgeweb.app', false, false, false, undefined, '/play/position')
    expect(position(turnTen)).toBe(false)
  })

  it('sends only bounded invite event data and the usual route and traffic labels', () => {
    const events = [
      { name: 'table-created', data: { kind: 'pod' } },
      { name: 'invite-action', data: { kind: 'pod', method: 'share' } },
      { name: 'guest-joined', data: { kind: 'table' } },
    ]
    for (const traffic of ['production', 'smoke']) {
      const track = filter('forgeweb.app', traffic === 'smoke')
      for (const event of events) {
        const path = event.name === 'table-created' ? '/play/friends' : '/play/table'
        expect(
          track({
            ...event,
            url: `${path}?as=2#private-code`,
            title: 'private title',
            id: 'private account',
            referrer: 'https://forgeweb.app/play/table#private-code',
          }),
        ).toEqual({
          ...event,
          url: path,
          title: `Forge Web ${path}`,
          referrer: 'https://forgeweb.app',
          tag: traffic,
          data: { ...event.data, traffic, display_mode: 'browser' },
        })
        expect(filter('localhost')({ ...event, url: path })).toBe(false)
      }
    }
  })

  it('counts an old invite as not found without exposing its code', () => {
    const track = filter('forgeweb.app', false, false, false, undefined, '/play/friend')
    const view = track({ url: '/play/friend#invite', title: 'invite' })
    expect(view).toMatchObject({ url: '/not-found', title: 'Forge Web /not-found' })
    expect(JSON.stringify(view)).not.toContain('invite')
    expect(track({ url: '/play/friend#invite', name: 'visit-start' })).toMatchObject({
      url: '/not-found',
    })
  })

  it('keeps a linked position document out entirely', () => {
    const track = filter('forgeweb.app', false, false, false, undefined, '/play/position')
    for (const type of ['event', 'identify', 'performance']) {
      expect(track({ url: '/decks' }, type)).toBe(false)
    }
  })

  it('reports the launch mode even when a game enters fullscreen', () => {
    for (const [mode, appleStandalone, expected] of [
      ['browser', false, 'browser'],
      ['fullscreen', false, 'browser'],
      ['standalone', false, 'pwa'],
      ['window-controls-overlay', false, 'pwa'],
      ['browser', true, 'pwa'],
    ] as const) {
      const launch = { mode: String(mode), appleStandalone }
      const track = filter('forgeweb.app', false, false, false, launch)
      launch.mode = 'fullscreen'
      expect(track({ url: '/play/game', name: 'game-start' })).toMatchObject({
        data: { display_mode: expected, traffic: 'production' },
      })
    }
  })

  it('adds launch mode to pageviews and custom events, not identity data', () => {
    const track = filter()
    for (const event of [{ url: '/' }, { url: '/', name: 'visit-start' }]) {
      expect(track(event)).toMatchObject({
        data: { display_mode: 'browser', traffic: 'production' },
      })
    }

    const identify = track({ url: '/', id: 'account-id', data: { existing: true } }, 'identify')
    expect(identify).toMatchObject({
      id: 'account-id',
      tag: 'production',
      data: { existing: true, traffic: 'production' },
    })
    expect(identify).not.toHaveProperty('data.display_mode')
    expect(track({ url: '/play/position', id: 'account-id' }, 'identify')).toBe(false)
  })

  it('excludes local previews and development routes', () => {
    expect(filter('127.0.0.1')({ url: '/' })).toBe(false)
    expect(filter('preview.example')({ url: '/' })).toBe(false)
    expect(filter()({ url: '/dev/game' })).toBe(false)
  })

  it('removes deck names, URL secrets, and private referrer paths', () => {
    const event = filter()({
      url: '/decks/Personal%20name?code=private#private',
      title: 'Personal name',
      referrer: 'https://mail.example/private?token=private',
      data: { mode: 'play' },
    })
    expect(event).toMatchObject({
      url: '/decks/:deckId',
      title: 'Forge Web /decks/:deckId',
      referrer: 'https://mail.example',
      data: { mode: 'play', traffic: 'production' },
    })
    expect(JSON.stringify(event)).not.toContain('private')
    expect(JSON.stringify(event)).not.toContain('Personal')
  })

  it('reports every production route as its pattern and only unknown paths as not found', () => {
    const track = filter()
    const production = ROUTES.filter(
      ({ pattern }) => !pattern.startsWith('/dev') && !pattern.startsWith('/challenges'),
    )
    expect(production.length).toBeGreaterThan(10)
    for (const { pattern } of production) {
      const path = pattern.replace(/:\w+/g, 'some-id')
      if (pattern === '/play/position' || pattern.startsWith('/replay/')) {
        expect(track({ url: path + '#private' })).toBe(false)
        continue
      }
      expect({ pattern, url: (track({ url: path }) as { url: string }).url }).toEqual({
        pattern,
        url: pattern,
      })
      if (path !== '/') {
        expect((track({ url: `${path}/` }) as { url: string }).url).toBe(pattern)
      }
    }
    for (const unknown of [
      '/missing',
      '/decks/a/b',
      '/watch',
      '/roadmap',
      '/challenge',
      '/challenges',
    ]) {
      expect((track({ url: unknown }) as { url: string }).url).toBe('/not-found')
    }
  })

  it('counts a returning player moved from Home as a Play visit', () => {
    expect(filter()({ url: '/' })).toMatchObject({ url: '/' })
    expect(filter('forgeweb.app', false, false, true)({ url: '/' })).toMatchObject({
      url: '/play/game',
    })
  })

  it('labels operator checks and tolerates blocked storage', () => {
    expect(filter('forgeweb.app', true)({ url: '/login' })).toMatchObject({
      tag: 'smoke',
      data: { traffic: 'smoke' },
    })
    expect(filter('forgeweb.app', false, true)({ url: '/' })).toMatchObject({ tag: 'production' })
  })

  it('drops untaggable smoke performance without excluding production metrics', () => {
    expect(filter('forgeweb.app', true)({ url: '/play/game', lcp: 500 }, 'performance')).toBe(false)
    expect(filter()({ url: '/play/game', lcp: 500 }, 'performance')).toMatchObject({
      url: '/play/game',
      lcp: 500,
      tag: 'production',
    })
  })
})

it('operator entry marks the tab before its first pageview', () => {
  const storage = new Map<string, string>()
  const window = {
    location: {
      href: 'https://forgeweb.app/play/game?traffic=smoke',
      hostname: 'forgeweb.app',
      origin: 'https://forgeweb.app',
    },
    sessionStorage: {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    forgeWebBeforeAnalytics: (
      _type: string,
      _payload: Record<string, unknown>,
    ): false | Record<string, unknown> => false,
  }
  runInNewContext(source, { window, URL })
  expect(window.forgeWebBeforeAnalytics('event', { url: '/play/game' })).toMatchObject({
    tag: 'smoke',
  })
  expect(window.forgeWebBeforeAnalytics('performance', { url: '/play/game' })).toBe(false)
})
