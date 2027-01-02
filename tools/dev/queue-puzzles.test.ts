import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { queuePuzzles } from '../queue-puzzles.ts'

const args = ['--url', 'http://127.0.0.1:8080', '--site', 'https://forgeweb.example']
const queuePath = '/api/operator/puzzles/queue'
const tokenName = 'LEYLINE_WEB_REPLAY_OPERATOR_TOKEN'
const fixture = (
  await Bun.file(new URL('../../e2e/fixtures/bolt-at-three-v1.pzl', import.meta.url)).text()
).replace('Cover:Lightning Bolt', 'Cover:lightning bolt')
const boltArt = 'https://art.example/lightning-bolt.jpg'
const fireIceArt = 'https://art.example/fire.jpg'

let directory: string
let originalToken: string | undefined
let output: ReturnType<typeof spyOn<typeof console, 'log'>>

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'queue-puzzles-'))
  originalToken = process.env[tokenName]
  process.env[tokenName] = 'test-token'
  output = spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
  output.mockRestore()
  if (originalToken === undefined) {
    delete process.env[tokenName]
  } else {
    process.env[tokenName] = originalToken
  }
  await rm(directory, { recursive: true, force: true })
})

async function draft(id: string, text = fixture) {
  const file = join(directory, `${id}.pzl`)
  await Bun.write(file, text)
  return file
}

function scryfall(url: URL, init: RequestInit) {
  expect(url.origin + url.pathname).toBe('https://api.scryfall.com/cards/named')
  const headers = new Headers(init.headers)
  expect(headers.get('User-Agent')).toBe('ForgeWeb/1.0')
  expect(headers.get('Accept')).toBe('application/json')
  expect(headers.has('Authorization')).toBe(false)
  switch (url.searchParams.get('exact')) {
    case 'lightning bolt':
      return Response.json({ name: 'Lightning Bolt', image_uris: { art_crop: boltArt } })
    case 'fire // ice':
      return Response.json({
        name: 'Fire // Ice',
        card_faces: [{}, { image_uris: { art_crop: fireIceArt } }],
      })
    default:
      return new Response(null, { status: 404 })
  }
}

test('checks covers first and confirms one save per puzzle in argument order', async () => {
  const first = await draft('z-first')
  const second = await draft('a-second', fixture.replace('lightning bolt', 'fire // ice'))
  const moved = await draft('moved')
  const calls: string[] = []
  const dates: string[] = []

  await queuePuzzles([...args, first, second, `2027-03-03=${moved}`], async (url, init) => {
    if (url.hostname === 'api.scryfall.com') {
      calls.push(`cover ${url.searchParams.get('exact')}`)
      return scryfall(url, init)
    }
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer test-token')
    calls.push(`${init.method} ${url.pathname}`)
    if (url.pathname === queuePath) {
      return Response.json({
        date: '2027-02-28',
        assignments: [
          { id: 'occupied', date: '2027-03-01' },
          { id: 'moved', date: '2027-03-05' },
        ],
      })
    }
    const { date, cover, position } = JSON.parse(String(init.body))
    dates.push(date)
    expect(cover).toBe(url.pathname.endsWith('a-second') ? 'Fire // Ice' : 'Lightning Bolt')
    expect(position).toStartWith('[state]\n')
    return Response.json({ id: url.pathname.split('/').at(-1), date })
  })

  expect(calls).toEqual([
    'cover lightning bolt',
    'cover fire // ice',
    'cover lightning bolt',
    `GET ${queuePath}`,
    'PUT /api/operator/puzzles/z-first',
    'PUT /api/operator/puzzles/a-second',
    'PUT /api/operator/puzzles/moved',
  ])
  expect(dates).toEqual(['2027-03-02', '2027-03-04', '2027-03-03'])
  expect(output.mock.calls.flat()).toEqual([
    `2027-03-02 UTC  z-first  https://forgeweb.example/challenge/z-first  Lightning Bolt  ${boltArt}`,
    `2027-03-04 UTC  a-second  https://forgeweb.example/challenge/a-second  Fire // Ice  ${fireIceArt}`,
    `2027-03-03 UTC  moved  https://forgeweb.example/challenge/moved  Lightning Bolt  ${boltArt}`,
  ])
})

test.each([
  ['invalid draft', 'Broken fixture', /bad:.*\[metadata\]/],
  [
    'unknown cover',
    fixture.replace('lightning bolt', 'Lightning Bolr'),
    /Unknown cover.*Lightning Bolr/,
  ],
  ['unreachable Scryfall', fixture, /Could not reach Scryfall.*lightning bolt/],
] as const)('saves nothing for %s', async (failure, text, message) => {
  const good = await draft('good')
  const bad = await draft('bad', text)
  let operatorCalls = 0
  let lookups = 0
  await expect(
    queuePuzzles([...args, good, bad], async (url, init) => {
      if (url.hostname !== 'api.scryfall.com') {
        operatorCalls++
        throw new Error('Unexpected operator request')
      }
      if (++lookups === 2 && failure === 'unreachable Scryfall') {
        throw new Error('Network down')
      }
      return scryfall(url, init)
    }),
  ).rejects.toThrow(message)
  expect(operatorCalls).toBe(0)
  expect(output).not.toHaveBeenCalled()
})

test('reports the server reason after a partial save and keeps that date on retry', async () => {
  const first = await draft('first')
  const second = await draft('second')
  const assignments = new Map<string, string>()
  const saved: string[] = []
  const fetcher: NonNullable<Parameters<typeof queuePuzzles>[1]> = async (url, init) => {
    if (url.hostname === 'api.scryfall.com') {
      return scryfall(url, init)
    }
    if (url.pathname === queuePath) {
      return Response.json({
        date: assignments.size ? '2027-03-03' : '2027-03-01',
        assignments: [...assignments].map(([id, date]) => ({ id, date })),
      })
    }
    const id = url.pathname.split('/').at(-1)!
    const { date } = JSON.parse(String(init.body))
    if (date === '2027-02-28') {
      return new Response('A new puzzle must have a future date.', { status: 409 })
    }
    assignments.set(id, date)
    saved.push(`${id}=${date}`)
    return Response.json({ id, date })
  }

  await expect(queuePuzzles([...args, first, `2027-02-28=${second}`], fetcher)).rejects.toThrow(
    'A new puzzle must have a future date.',
  )
  expect(saved).toEqual(['first=2027-03-02'])
  expect(output).toHaveBeenCalledTimes(1)
  expect(output.mock.calls[0]?.[0]).toContain('2027-03-02 UTC  first')

  await queuePuzzles([...args, first, second], fetcher)
  expect(saved).toEqual(['first=2027-03-02', 'first=2027-03-02', 'second=2027-03-04'])
})
