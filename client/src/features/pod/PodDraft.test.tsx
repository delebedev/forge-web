import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { pickFromOffer, PodDraft } from './PodDraft'
import type { PodScreenProps } from './pod-screen'

const friend = { ready: false, challenging: null, playing: false }
const view = {
  seat: 0,
  round: 1,
  pick: 2,
  turn: 14,
  packId: 0,
  pack: ['Island', 'Shock', 'Island'],
  pool: ['Opt'],
  sidePicks: ['Opt'],
  complete: false,
}
const state: PodScreenProps['state'] = {
  revision: 30,
  you: 0,
  host: 0,
  people: [
    { ...friend, seat: 0, name: 'Alex', waiting: false, connected: true },
    { ...friend, seat: 1, name: 'Jo', waiting: false, connected: true },
    { ...friend, seat: 2, name: 'Kim', waiting: true, connected: true },
    { ...friend, seat: 3, name: 'Sam', waiting: false, connected: false },
  ],
  packSets: ['FDN', 'FDN', 'FDN'],
  view,
  submitted: false,
  deck: null,
  duel: null,
}

test('picks the exact copy in the current offer independently of room revisions', () => {
  const choice = { turn: 14, packId: 0, slot: 2, card: 'Island', sideboard: true }
  expect(pickFromOffer(state, true, 2, 'Island', true)).toEqual(choice)
  expect(pickFromOffer({ ...state, revision: 31 }, true, 2, 'Island', true)).toEqual(choice)
  expect(pickFromOffer(state, true, 2, 'Shock', false)).toBeUndefined()
  expect(pickFromOffer(state, true, -1, 'Island', false)).toBeUndefined()
  expect(pickFromOffer(state, false, 2, 'Island', false)).toBeUndefined()
  expect(pickFromOffer({ ...state, submitted: true }, true, 2, 'Island', false)).toBeUndefined()
  expect(
    pickFromOffer({ ...state, view: { ...view, packId: null } }, true, 2, 'Island', false),
  ).toBeUndefined()
})

test('shows the outstanding players, pass direction and held cards while waiting for a pack', () => {
  const html = renderToStaticMarkup(
    <PodDraft
      state={{ ...state, view: { ...view, packId: null, pack: [] } }}
      connected
      send={() => {}}
      onLeave={() => {}}
    />,
  )
  expect(html).toContain('Waiting for a pack')
  expect(html).not.toContain('role="progressbar"')
  expect(html).toContain('Still picking: Jo')
  expect(html).toContain('Disconnected: Sam')
  expect(html).toContain('Pass right')
  expect(html).toContain('Pack 2')
  expect(html).toContain('Sideboard')
  expect(html).toContain('Opt')
  expect(html).toContain('Leave draft')
})

test('does not offer a pick while card metadata could still reorder the pack', () => {
  const html = renderToStaticMarkup(
    <PodDraft state={state} connected send={() => {}} onLeave={() => {}} />,
  )
  expect(html).toContain('Loading your pack')
  expect(html).toContain('role="progressbar"')
  expect(html).toContain('Leave draft')
  expect(html).not.toContain('Pick a card')
})

test('a host rebuilding pending picks sees the download wait instead of a submitted pick', () => {
  const html = renderToStaticMarkup(
    <PodDraft
      state={{ ...state, submitted: true, view: { ...view, pack: [] } }}
      connected
      downloadWaiting
      send={() => {}}
      onLeave={() => {}}
    />,
  )
  expect(html).toContain('Still downloading game files…')
  expect(html).not.toContain('Submitting your pick…')
})
