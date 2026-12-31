import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PodPerson } from '@contract/pod-wire'
import { PodLobby } from './PodLobby'
import type { PodLobbyProps } from './pod-screen'

const player = (seat: number, name: string, connected = true): PodPerson => ({
  seat,
  name,
  connected,
  waiting: false,
  ready: false,
  challenging: null,
  playing: false,
})

function lobby(state: Partial<PodLobbyProps['state']> = {}, connected = true, busy = false) {
  return renderToStaticMarkup(
    <PodLobby
      state={{
        revision: 0,
        you: 5,
        host: 5,
        people: [player(5, 'Robin'), player(2, 'Alex', false)],
        packSets: null,
        view: null,
        submitted: false,
        deck: null,
        duel: null,
        ...state,
      }}
      invite="https://example.test/play/pod#invite"
      connected={connected}
      send={() => {}}
      start={() => {}}
      busy={busy}
      onLeave={() => {}}
    />,
  )
}

test('the host sees all eight positions in order and can move or remove players', () => {
  const html = lobby()
  expect(html.match(/<li\b/g)).toHaveLength(8)
  expect(html.indexOf('Alex')).toBeLessThan(html.indexOf('Robin'))
  expect(html).toContain('Move Robin from seat 6')
  expect(html).toContain('Remove Alex from seat 3')
  expect(html).not.toContain('Remove Robin')
  expect(html).toContain('2 players · 6 bots')
  expect(html).toContain('Waiting for Alex to reconnect.')
  expect(html).toContain('Copy invite link')
  expect(html).toContain('Close pod')
})

test('the guest can rename or leave without host controls', () => {
  const html = lobby({ you: 2 })
  expect(html).toContain('Change name')
  expect(html).toContain('Leave pod')
  expect(html).toContain('Robin is hosting.')
  expect(html).toContain('<summary>How hosting works</summary>')
  expect(html).toContain('everyone’s packs and picks')
  expect(html).not.toContain('Booster lineup')
  expect(html).not.toContain('Move Robin')
  expect(html).not.toContain('Remove Alex')
})

test('the connection state separates joining from rejoining a known seat', () => {
  expect(lobby({ people: [] }, false)).toContain('Connecting to the draft pod')
  const rejoining = lobby({}, false)
  expect(rejoining).toContain('Reconnecting to the draft pod…')
  expect(rejoining).toMatch(/<button[^>]*disabled[^>]*>Change name<\/button>/)
})

test('opening boosters keeps the host exit and shows activity without a second start action', () => {
  const html = lobby({}, true, true)
  expect(html).toContain('Opening boosters')
  expect(html).toContain('role="progressbar"')
  expect(html).toContain('Close pod')
  expect(html).not.toContain('Start draft')
})
