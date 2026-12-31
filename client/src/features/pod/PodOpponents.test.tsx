import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PodPerson } from '@contract/pod-wire'
import { PodOpponents } from './PodOpponents'

const player = (seat: number, name: string, change: Partial<PodPerson> = {}): PodPerson => ({
  seat,
  name,
  connected: true,
  waiting: false,
  ready: true,
  challenging: null,
  playing: false,
  ...change,
})

function screen(people: PodPerson[], connected = true, submitted = true) {
  return renderToStaticMarkup(
    <PodOpponents
      state={{
        revision: 4,
        you: 5,
        host: 1,
        people,
        packSets: ['FDN', 'FDN', 'FDN'],
        view: {
          seat: 5,
          round: 2,
          turn: 44,
          pick: 14,
          packId: null,
          pack: [],
          pool: [],
          sidePicks: [],
          complete: true,
        },
        submitted: false,
        deck: submitted ? { name: 'Draft', list: '40 Forest' } : null,
        duel: null,
      }}
      connected={connected}
      send={() => {}}
      onEdit={() => {}}
      onLeave={() => {}}
    />,
  )
}

test('only connected ready opponents can be challenged, and incoming challenges can be accepted', () => {
  const html = screen([
    player(5, 'Robin'),
    player(1, 'Alex', { challenging: 5 }),
    player(0, 'Bill'),
    player(2, 'Cleo', { ready: false }),
    player(3, 'Dan', { connected: false }),
    player(7, 'Eli', { playing: true }),
  ])
  expect(html).toContain('Accept challenge from Alex')
  expect(html).toContain('Challenge Bill')
  expect(html).not.toContain('Challenge Robin')
  expect(html).not.toContain('Challenge Cleo')
  expect(html).not.toContain('Challenge Dan')
  expect(html).not.toContain('Challenge Eli')
  expect(html).toContain('Building a deck')
  expect(html).toContain('Disconnected')
  expect(html).toContain('In a game')
})

test('an outgoing challenge can be withdrawn, and the deck can be edited', () => {
  const html = screen([player(5, 'Robin', { challenging: 1 }), player(1, 'Alex')])
  expect(html).toContain('Withdraw challenge to Alex')
  expect(html).toContain('Challenge sent')
  expect(html).toContain('Edit deck')
  expect(html).toContain('Leave pod')
})

test('an unsubmitted deck cannot challenge and reconnecting disables edits', () => {
  const players = [player(5, 'Robin'), player(1, 'Alex')]
  expect(screen(players, true, false)).toMatch(/<button[^>]*disabled[^>]*>Challenge<\/button>/)
  expect(screen(players, false)).toMatch(/<button[^>]*disabled[^>]*>Edit deck<\/button>/)
})

test.each([
  ['a phone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)', true],
  ['a computer', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', false],
])('%s sees the warning to keep the page open only when it needs it', (_, userAgent, warned) => {
  const own = Object.getOwnPropertyDescriptor(navigator, 'userAgent')
  Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true })
  try {
    const html = screen([player(5, 'Robin'), player(1, 'Alex')])
    expect(html.includes('the screen on until your game ends')).toBe(warned)
  } finally {
    if (own) {
      Object.defineProperty(navigator, 'userAgent', own)
    } else {
      Reflect.deleteProperty(navigator, 'userAgent')
    }
  }
})
