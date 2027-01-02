import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import type * as SessionReplay from './session-replay'
import { sessionReplayAllowed } from './session-replay'

const CODE = 'k7Qm2xVb9TzR4wLp'
const UMAMI = 'https://a.forgeweb.app'
const MINUTE = 60_000

/** A page with the network, idle time and script loading replaced. */
async function openPage() {
  const sent: string[] = []
  const scripts: { src: string; dataset: Record<string, string> }[] = []
  const idle: (() => void)[] = []
  const page = {
    location: { href: '', hostname: 'forgeweb.app', pathname: '/play/game' },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    fetch: (_url: string, init?: RequestInit) => {
      sent.push(String(init?.body))
      return Promise.resolve(new Response())
    },
  }
  const globals: Record<string, unknown> = {
    window: page,
    document: {
      readyState: 'complete',
      createElement: () => ({ dataset: {} }),
      head: { append: (script: (typeof scripts)[number]) => scripts.push(script) },
    },
    requestIdleCallback: (run: () => void) => idle.push(run),
    setTimeout: (run: () => void) => idle.push(run),
  }
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  // The module keeps one page's state, so each page gets its own copy.
  const module = `./session-replay?page=${Math.random()}`
  const replay = (await import(module)) as typeof SessionReplay

  return {
    ...replay,
    page,
    sent,
    scripts,
    settle: () => idle.splice(0).forEach((run) => run()),
    upload: (kind: 'record' | 'heatmap', ...events: object[]) =>
      page.fetch(`${UMAMI}/api/record`, {
        method: 'POST',
        body: JSON.stringify({ type: kind, payload: { website: 'w', events } }),
      }),
  }
}

const names = ['window', 'document', 'requestIdleCallback', 'setTimeout', 'PROD'] as const
const originals = names.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)
const production = process.env['PROD']

beforeEach(() => {
  process.env['PROD'] = 'true'
  setSystemTime(new Date('2026-12-29T12:00:00Z'))
})

afterEach(() => {
  setSystemTime()
  if (production === undefined) {
    delete process.env['PROD']
  } else {
    process.env['PROD'] = production
  }
  for (const [name, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, name)
    }
  }
})

const pass = (ms: number) => setSystemTime(new Date(Date.now() + ms))

it('is off: a visit loads no recorder and keeps its own fetch', async () => {
  const visit = await openPage()
  const { fetch } = visit.page
  visit.startSessionReplay()
  visit.pauseSessionReplay()()
  visit.settle()
  expect(visit.scripts).toHaveLength(0)
  expect(visit.page.fetch).toBe(fetch)
})

describe('session replay, when on', () => {
  it('loads the recorder once in every visit, when the page is idle', async () => {
    const visit = await openPage()
    visit.startSessionReplay(true)
    expect(visit.scripts).toHaveLength(0)
    visit.settle()
    visit.settle()
    expect(visit.scripts).toEqual([
      {
        src: `${UMAMI}/recorder.js?v=3.3.1`,
        dataset: { websiteId: '6848b600-243c-4cda-aca4-efdd3ea9ec1e' },
      },
    ])
  })

  it.each(['/match/constructed', '/challenge/some-puzzle'])(
    'waits at %s for its board, or for the player to leave',
    async (address) => {
      const visit = await openPage()
      visit.page.location.pathname = address
      visit.startSessionReplay(true)
      visit.settle()
      visit.settle()
      expect(visit.scripts).toHaveLength(0)
      visit.page.location.pathname = '/play/game'
      visit.settle()
      expect(visit.scripts).toHaveLength(1)
    },
  )

  it('loads after the game when the page opens in one', async () => {
    const visit = await openPage()
    visit.startSessionReplay(true)
    const leave = visit.pauseSessionReplay()
    visit.settle()
    expect(visit.scripts).toHaveLength(0)
    pass(MINUTE)
    leave()
    const leaveNext = visit.pauseSessionReplay()
    visit.settle()
    expect(visit.scripts).toHaveLength(0)
    pass(MINUTE)
    leaveNext()
    pass(1)
    visit.settle()
    expect(visit.scripts).toHaveLength(1)
  })

  it('sends nothing that happened in a game, clicks and mouse moves included', async () => {
    const visit = await openPage()
    visit.startSessionReplay(true)
    const at = (type: string) => ({ type, timestamp: Date.now() })
    const mouse = (timeOffset: number) => ({
      ...at('mouse'),
      data: {
        source: 1,
        positions: [
          { x: 1, y: 1, timeOffset },
          { x: 2, y: 2, timeOffset: 0 },
        ],
      },
    })
    const before = at('setup')
    pass(1)
    const leave = visit.pauseSessionReplay()
    const opened = at('board')
    pass(100)
    // This batch of mouse moves began at setup and ended on the board.
    const across = mouse(-400)
    pass(MINUTE)
    const inGame = [opened, across, at('click')]
    leave()
    pass(300)
    for (const kind of ['record', 'heatmap'] as const) {
      visit.sent.length = 0
      // This batch of mouse moves began on the board.
      await visit.upload(kind, ...inGame, mouse(-400))
      expect(visit.sent).toEqual([])
      await visit.upload(kind, before, ...inGame, mouse(-200), at('back'))
      expect(visit.sent).toHaveLength(1)
      const { payload } = JSON.parse(visit.sent[0]!) as { payload: { events: { type: string }[] } }
      expect(payload.events.map(({ type }) => type)).toEqual(['setup', 'mouse', 'back'])
    }
  })

  it('sends no invite, in any of the shapes the recorder uses', async () => {
    const visit = await openPage()
    visit.startSessionReplay(true)
    const timestamp = Date.now()
    const table = `https://forgeweb.app/play/table?as=2#${CODE}`
    const link = {
      type: 2,
      timestamp,
      data: { node: { tagName: 'a', attributes: { href: table }, id: 7 } },
    }
    await visit.upload(
      'record',
      { type: 4, timestamp, data: { href: table, width: 1280, height: 800 } },
      link,
      { type: 5, timestamp, data: { tag: 'url-change', payload: { url: table } } },
      // A large event goes out as pieces of its own JSON.
      { type: 'umami:rrweb-event-fragment', timestamp, data: { value: JSON.stringify(link) } },
    )
    const returnTo = encodeURIComponent(`/play/table?pod#${CODE}`)
    await visit.upload(
      'heatmap',
      { type: 'click', timestamp, url: table, x: 10, y: 20 },
      { type: 'scroll', timestamp, url: `https://forgeweb.app/play/friend#${CODE}` },
      { type: 'click', timestamp, url: `https://forgeweb.app/play/position#${CODE}` },
      { type: 'click', timestamp, url: `https://forgeweb.app/login?returnTo=${returnTo}` },
    )
    expect(visit.sent).toHaveLength(2)
    expect(visit.sent.join()).not.toContain(CODE)
    const [replay, heatmap] = visit.sent.map(
      (body) => (JSON.parse(body) as { payload: { events: object[] } }).payload.events,
    )
    expect(replay).toHaveLength(4)
    expect(heatmap).toHaveLength(4)
    expect(replay![0]).toMatchObject({
      data: { href: 'https://forgeweb.app/play/table?as=2', width: 1280 },
    })
  })

  it('drops an upload it cannot read and leaves every other request alone', async () => {
    const visit = await openPage()
    visit.startSessionReplay(true)
    for (const body of ['not json', undefined, new Blob(['{}'])]) {
      await visit.page.fetch(`${UMAMI}/api/record`, { body })
    }
    expect(visit.sent).toEqual([])
    await visit.page.fetch('/api/decks', { body: `/play/table#${CODE}` })
    expect(visit.sent).toEqual([`/play/table#${CODE}`])
  })

  it('stays out of previews, development, linked positions and operator smoke', () => {
    const allowed = (address: string, live = true) => {
      const { href, hostname, pathname } = new URL(address)
      const stored = new Map<string, string>()
      const sessionStorage = {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      }
      return sessionReplayAllowed({ location: { href, hostname, pathname }, sessionStorage }, live)
    }
    for (const path of ['/', '/decks/1', '/play/limited', '/play/friends', '/play/table?pod#x']) {
      expect(allowed(`https://forgeweb.app${path}`)).toBe(true)
    }
    expect(allowed('https://forgeweb.app/', false)).toBe(false)
    expect(allowed('http://127.0.0.1/')).toBe(false)
    for (const path of [
      '/dev/game',
      '/replay/example#f=4',
      '/play/position#x',
      '/play/game?traffic=smoke',
    ]) {
      expect(allowed(`https://forgeweb.app${path}`)).toBe(false)
    }
  })
})

it('has no board that session replay can see', () => {
  const root = new URL('../../', import.meta.url).pathname
  const source = (file: string) => readFileSync(root + file, 'utf8')
  const users = (used: RegExp) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter(
        (file) => file.endsWith('.tsx') && !/\.(test|stories)\.|\/(catalogue|dev)\//.test(file),
      )
      .filter((file) => used.test(source(file)))
      .sort()
  // Every game: GrePlay pauses, and GameReview is a part of it.
  expect(users(/<Board$|<Board\s/m)).toEqual([
    'features/match/GameReview.tsx',
    'features/match/GrePlay.tsx',
    'features/replay/Replay.tsx',
  ])
  expect(source('features/match/GrePlay.tsx')).toContain('useLayoutEffect(pauseSessionReplay, [])')
  expect(source('features/match/GrePlay.tsx')).toContain("'public-theme rr-block'")
  expect(source('features/match/GameReview.tsx')).toContain('${styles.room} rr-block')
  expect(users(/import\('\.\/GameReview'\)|from '\.\/GameReview'/)).toEqual([
    'features/match/GrePlay.tsx',
  ])
  // The landing's game is a box the recorder leaves empty; only the published game is public.
  expect(users(/<Replay\s/)).toEqual(['app/ShellRoot.tsx', 'features/replay/CuratedReplays.tsx'])
  expect(source('features/replay/CuratedReplays.tsx')).toContain("cx(styles.board, 'rr-block')")
  expect(source('features/replay/Replay.tsx')).toContain('public-theme rr-block')
  expect(source('app/ShellRoot.tsx')).toContain("route === 'replay' && !import.meta.env.DEV")
})
