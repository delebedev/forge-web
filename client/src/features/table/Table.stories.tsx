import { useState } from 'react'
import { BrowserEngine } from '@engine/worker/browser-engine'
import { limitedSets } from '@features/limited/Limited.stories.fixtures'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, spyOn, userEvent, waitFor, within } from 'storybook/test'
import { TABLE_CLOSE, type LastGame, type TableCloseReason } from '@contract/table-wire'
import { greStore } from '@engine/runtime/gre-store'
import { openingHandBoard, outcomeBoard } from '@features/match/catalogue/fixtures'
import { courseRecordServer } from '@shared/api/course-records-test-server'
import { authStore } from '@shared/auth/auth'
import { installCardIndexForTest } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { WhatsNewProvider } from '@features/whats-new/WhatsNewController'
import { RouterProvider } from '@shared/router'
import { OpenTable } from './OpenTable'
import { ending } from './TableEnd'
import { TablePage } from './TablePage'
import {
  ana,
  ben,
  cleo,
  computer,
  empty,
  fakeSession,
  playing,
  STARTERS,
  tableOf,
  viewOf,
} from './Table.stories.fixtures'
import type { CreateTableFn, CreateTableResult, TableEnd, TableSession, TableView } from './session'

type Args = {
  view: TableView
  canUseSavedDecks: boolean
  savedSeat?: TableSession['savedSeat']
  joinedNearby?: boolean
}
type Session = ReturnType<typeof fakeSession> &
  Pick<TableSession, 'tryNearby' | 'pairNearby' | 'savedSeat' | 'inviteNearby' | 'joinedNearby'>
/** The session of the story on screen, for its `play`. */
let session: Session

export default {
  title: 'Play/Table',
  id: 'play-table',
  // startWait and after supply play functions the static index can't see.
  tags: ['check-render'],
  parameters: { layout: 'fullscreen' },
  args: { canUseSavedDecks: false, view: viewOf(tableOf([ana()])) },
  argTypes: { view: { table: { disable: true } } },
  loaders: [
    ({ args }) => {
      session = fakeSession(args.view)
      session.savedSeat = args.savedSeat
      session.joinedNearby = args.joinedNearby
      if (args.view.nearby) {
        session.tryNearby = fn()
        session.inviteNearby = fn<NonNullable<TableSession['inviteNearby']>>((show) => {
          show(['Sample invite'])
          return { scan: fn(), close: fn() }
        })
      }
      if (args.savedSeat || (args.view.screen === 'game' && args.view.nearby)) {
        session.pairNearby = fn<NonNullable<TableSession['pairNearby']>>((_seat, _game, show) => {
          if (args.view.table?.you === 1) {
            show(['Sample code'])
          }
          return { scan: fn(), close: fn() }
        })
      }
      return { session }
    },
  ],
  render: (_, { loaded }) => (
    <RouterProvider>
      <WhatsNewProvider>
        <TablePage session={loaded['session'] as Session} />
      </WhatsNewProvider>
    </RouterProvider>
  ),
} satisfies Meta<Args>

type Story = StoryObj<Args>

const button = (name: string) => screen.getByRole('button', { name })
const seat = (number: number) => within(screen.getByRole('region', { name: `Seat ${number}` }))
const press = (name: string) => userEvent.click(button(name))

/** Chooses a seat's deck in the tiles that open in the page. */
async function choose(owner: string, deck: string) {
  await userEvent.click(
    screen.getByRole('button', { name: new RegExp(`^(Choose|Change): ${owner}`) }),
  )
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${deck}`) }))
  await waitFor(() => expect(screen.queryByRole('region', { name: /^Choose a deck/ })).toBeNull())
}

const groupStart = 'a'.repeat(32)

export const NearbyHost: Story = {
  args: {
    view: viewOf(tableOf([ana(), ben()], { groupStart }), {
      nearby: { state: 'available', count: 0 },
    }),
  },
  play: async () => {
    const enable = button('Allow Forge Nearby')
    await expect(enable).toHaveAccessibleDescription(/network address/)
    await expect(session.tryNearby).not.toHaveBeenCalled()
    await press('Allow Forge Nearby')
    await expect(session.tryNearby).toHaveBeenCalledTimes(1)
    session.show({ nearby: { state: 'available', count: 1 } })
    await expect(await screen.findByText(/^1 player connected directly/)).toBeVisible()
    await expect(button('Allow Forge Nearby')).toHaveAccessibleDescription(/network address/)
    session.show({ nearby: { state: 'waiting', count: 0 } })
    await expect(await screen.findByText('Players can now connect directly.')).toBeVisible()
    session.show({ nearby: { state: 'direct', count: 1 } })
    await expect(await screen.findByText(/^1 player connected directly/)).toBeVisible()
    await expect(button('Start with 2 players')).toBeEnabled()
    session.show({ nearby: { state: 'available', count: 0 } })
  },
}

export const NearbyGuest: Story = {
  args: {
    view: viewOf(tableOf([ana(), ben()], { format: 'constructed', you: 2 }), {
      nearby: { state: 'available', count: 0 },
    }),
  },
  play: async () => {
    const connect = button('Connect directly')
    await expect(connect).toHaveAccessibleDescription(/host your network address/)
    await expect(session.tryNearby).not.toHaveBeenCalled()
    await press('Connect directly')
    session.show({ nearby: { state: 'connecting', count: 0 } })
    await expect(await screen.findByText('Trying a direct connection…')).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Connect directly' })).toBeNull()
    session.show({ nearby: { state: 'fallback', count: 0 } })
    await expect(await screen.findByText('Playing through the server.')).toBeVisible()
    await press('Try again')
    await expect(session.tryNearby).toHaveBeenCalledTimes(2)
    session.show({ nearby: { state: 'direct', count: 1 } })
    await expect(await screen.findByText('Connected directly to the host.')).toBeVisible()
    await expect(button('Show QR')).toBeVisible()
    session.show({ nearby: undefined })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Forge Nearby' })).toBeNull())
    session.show({ nearby: { state: 'available', count: 0 } })
  },
}

/** The host can start with the ready players while a seat stays open. */
export const HostLobby: Story = {
  args: { view: viewOf(tableOf([ana({ deck: null, ready: false }), ben()], { groupStart })) },
  play: async () => {
    await expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
    await expect(screen.getByText('Waiting for you to choose a deck.')).toBeVisible()
    await expect(button('Start with 2 players')).toBeDisabled()
    await press('Add computer to seat 3')
    await expect(seat(3).getByRole('heading', { name: 'Giada' })).toHaveFocus()
    await choose('Giada’s deck', STARTERS.vivi)
    await expect(seat(3).getByRole('heading', { name: 'Vivi' })).toBeVisible()
    await press('Close seat 4')
    await press('Open seat 4')
    await expect(button('Start with 3 players')).toBeDisabled()
    await choose('Your deck', STARTERS.krenko)
    await press('Remove Ben from seat 2')
    await expect(screen.getByText(/Ben loses their seat/)).toBeVisible()
    await press('Cancel')
    await expect(session.remove).not.toHaveBeenCalled()
    await expect(button('Start with 3 players')).toBeEnabled()
    await expect(button('Show QR')).toBeVisible()
    await press('Remove computer from seat 3')
    await expect(button('Add computer to seat 3')).toBeVisible()
    await press('Start with 2 players')
    await expect(session.start).toHaveBeenCalledWith(groupStart)
    await expect(
      await screen.findByRole('progressbar', { name: 'Dealing opening hands' }),
    ).toBeVisible()
  },
}

export const GuestLobby: Story = {
  args: { view: viewOf(tableOf([ana(), ben({ deck: null, ready: false })], { you: 2 })) },
  play: async () => {
    await expect(button('I’m ready, seat 2')).toBeDisabled()
    await choose('Your deck', STARTERS.teval)
    await press('I’m ready, seat 2')
    await expect(button('I’m not ready, seat 2')).toBeVisible()
    await press('Change name in seat 2')
    const name = screen.getByRole('textbox', { name: 'Your name in seat 2' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Benno{Enter}')
    await expect(screen.getByRole('heading', { name: 'Benno' })).toBeVisible()
    await expect(button('Change name in seat 2')).toHaveFocus()
    await expect(screen.queryByRole('button', { name: /computer|Close seat|Start/ })).toBeNull()
  },
}

function BrowsingTable({ room }: { room: Session }) {
  const [away, setAway] = useState(false)
  const [preparationKey] = useState(() => crypto.randomUUID())
  return (
    <RouterProvider>
      <WhatsNewProvider>
        <button onClick={() => setAway(!away)}>{away ? 'Return' : 'Browse'}</button>
        <TablePage
          session={room}
          preparationKey={preparationKey}
          away={away && <p>Browsing decks</p>}
        />
      </WhatsNewProvider>
    </RouterProvider>
  )
}

export const PausedBuilder: Story = {
  args: {
    view: viewOf(tableOf([ana(), ben({ deck: null, ready: false })], { format: 'draft', you: 2 })),
  },
  beforeEach: () => {
    installCardIndexForTest(testCardIndex([{ grpId: 1, name: 'Shock' }], limitedSets))
    const catalog = spyOn(BrowserEngine.prototype, 'catalogVersion').mockResolvedValue('test')
    const sealed = spyOn(BrowserEngine.prototype, 'limited').mockResolvedValue({ pool: ['Shock'] })
    return () => {
      catalog.mockRestore()
      sealed.mockRestore()
      installCardIndexForTest(null)
    }
  },
  render: (_, { loaded }) => <BrowsingTable room={loaded['session'] as Session} />,
  play: async () => {
    await press('Choose: Your deck')
    await press('Sealed')
    await userEvent.click(await screen.findByRole('button', { name: 'Open Packs' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Add Plains' }))
    const builder = screen.getByRole('region', { name: 'Sealed deck' })
    await waitFor(() => expect(builder).toHaveTextContent('1/40'))
    await press('Browse')
    await expect(builder).not.toBeVisible()
    await expect(screen.getByText('Browsing decks')).toBeVisible()
    await press('Return')
    await expect(builder).toBeVisible()
    await expect(builder).toHaveTextContent('1/40')
    await press('Leave table')
    await expect(screen.getByRole('dialog')).toHaveTextContent('Sealed pool')
    await press('Stay')
    await press('← Back to table')
    await userEvent.click(await screen.findByRole('button', { name: 'Choose: Your deck' }))
    await press('Booster Draft')
    await press('Back to table')
    await userEvent.click(await screen.findByRole('button', { name: 'Choose: Your deck' }))
    await press('Sealed')
    await expect(await screen.findByRole('region', { name: 'Sealed deck' })).toHaveTextContent(
      '1/40',
    )
    await expect(session.pickDeck).not.toHaveBeenCalled()
  },
}

/** Leaving setup returns to the seat. A saved Limited list keeps duplicate spells and its sideboard. */
export const LimitedTable: Story = {
  args: { view: viewOf(tableOf([ana({ deck: null, ready: false }), ben()], { format: 'draft' })) },
  beforeEach: async () => {
    const server = courseRecordServer()
    const mainDeck = [
      { cardName: 'Mountain', quantity: 35 },
      { cardName: 'Shock', quantity: 5 },
    ]
    server.put('QuickDraft_FDN_20260223', {
      kind: 'draft',
      set: 'FDN',
      seed: 1,
      picks: [],
      catalogVersion: 'test',
      pool: [],
      deck: { mainDeck, sideboard: [{ cardName: 'Forest', quantity: 2 }] },
      botDecks: [],
      wins: 0,
      losses: 0,
      phase: 'games',
    })
    const real = window.fetch
    const request = spyOn(window, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      return url.includes('/api/course-records')
        ? server.fetch(url, init)
        : real.call(window, input, init)
    })
    installCardIndexForTest(
      testCardIndex(['Mountain', 'Shock', 'Forest'].map((name, i) => ({ grpId: i + 1, name }))),
    )
    await waitFor(() => expect(authStore.ready).toBe(true))
    authStore.setAuthenticated({ id: 'player-1', name: 'Player' })
    return () => {
      installCardIndexForTest(null)
      request.mockRestore()
      authStore.clear()
    }
  },
  play: async () => {
    await press('Choose: Your deck')
    await expect(screen.getByText(/draft separately against seven bots/)).toBeVisible()
    await press('Booster Draft')
    await press('Back to table')
    await screen.findByRole('button', { name: 'Choose: Your deck' })
    await expect(session.pickDeck).not.toHaveBeenCalled()
    session.checkDeck.mockResolvedValue({
      mainboard: [
        { name: 'Mountain', quantity: 35 },
        { name: 'Shock', quantity: 5 },
      ],
      sideboard: [{ name: 'Forest', quantity: 2 }],
      commandZone: [],
      errors: [],
    })
    await press('Choose: Your deck')
    await userEvent.click(await screen.findByRole('button', { name: /Draft · FDN/ }))
    const list = '[Deck]\n35 Mountain\n5 Shock\n[Sideboard]\n2 Forest'
    await waitFor(() =>
      expect(session.pickDeck).toHaveBeenCalledWith({ name: 'Draft · FDN', list }),
    )
    await expect(session.checkDeck).toHaveBeenCalledWith(list, undefined, true)
  },
}

/** Decks save with any card, so the table checks a saved one before it takes the seat. */
export const SavedDeckRefused: Story = {
  args: { view: viewOf(tableOf([ana({ deck: null, ready: false })])) },
  beforeEach: async () => {
    const saved = {
      id: 'saved',
      playerId: 'player-1',
      name: 'Too many rings',
      format: 'Commander',
      mainDeck: [
        { cardName: 'Plains', quantity: 97 },
        { cardName: 'Sol Ring', quantity: 2 },
      ],
      sideboard: [],
      commandZone: [{ cardName: 'Akroma, Angel of Fury', quantity: 1 }],
    }
    const real = window.fetch
    const request = spyOn(window, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      return url.includes('/api/decks')
        ? Response.json(url.includes('/api/decks/') ? saved : [saved])
        : real.call(window, input, init)
    })
    installCardIndexForTest(
      testCardIndex([
        { grpId: 1, name: 'Plains', types: 'Basic Land — Plains' },
        { grpId: 2, name: 'Sol Ring', types: 'Artifact' },
        { grpId: 3, name: 'Akroma, Angel of Fury', types: 'Legendary Creature — Angel' },
      ]),
    )
    await waitFor(() => expect(authStore.ready).toBe(true))
    authStore.setAuthenticated({ id: 'player-1', name: 'Player' })
    return () => {
      installCardIndexForTest(null)
      request.mockRestore()
      authStore.clear()
    }
  },
  play: async () => {
    const refusal = 'Sol Ring allows at most 1 copy.'
    const checked = Promise.withResolvers<Awaited<ReturnType<typeof session.checkDeck>>>()
    session.checkDeck.mockReturnValue(checked.promise)
    await userEvent.click(screen.getByRole('button', { name: /^Choose: Your deck/ }))
    await userEvent.click(await screen.findByRole('button', { name: /^Too many rings/ }))
    await expect(await screen.findByText('Checking this deck…')).toHaveRole('status')
    await expect(screen.getByRole('group', { name: 'Seats' })).toBeDisabled()
    checked.resolve({ mainboard: [], sideboard: [], commandZone: [], errors: [refusal] })
    await expect(await screen.findByText(refusal)).toHaveRole('alert')
    await expect(screen.getByRole('group', { name: 'Seats' })).toBeEnabled()
    await expect(session.pickDeck).not.toHaveBeenCalled()
  },
}

/** A list pasted at a table goes to the seat, and nothing is lost unsaid. */
export const PastedDeck: Story = {
  args: { view: viewOf(tableOf([ana({ deck: null, ready: false }), ben(), cleo()])) },
  beforeEach: () => {
    installCardIndexForTest(
      testCardIndex([
        { grpId: 1, name: 'Plains' },
        { grpId: 2, name: 'Akroma, Angel of Fury', canBeCommander: true },
      ]),
    )
    return () => installCardIndexForTest(null)
  },
  play: async () => {
    async function paste() {
      await press('Import deck')
      const box = await screen.findByRole('textbox', { name: 'Paste your deck list' })
      await userEvent.type(box, '1 Akroma, Angel of Fury\n99 Plains')
      await press('Open')
      await screen.findByText(/For this table only/)
      await waitFor(() => expect(button('Play')).toBeEnabled())
      return button('Play')
    }
    await press('Choose: Your deck')
    const lost = await paste()
    session.show({ link: 'retrying' })
    await userEvent.click(lost)
    await expect(await screen.findByText(/Choose it again/)).toBeVisible()
    await expect(session.pickDeck).not.toHaveBeenCalled()
    session.show({ link: 'open' })
    await userEvent.click(await paste())
    // The page read the list both times; the host only checked the deck.
    for (const [, , importing] of session.checkDeck.mock.calls) {
      await expect(importing).toBe(false)
    }
    // The only card of the list that can lead it gives the deck its name.
    await expect(await seat(1).findByText('Akroma, Angel of Fury')).toBeVisible()
    await expect(await screen.findByRole('button', { name: 'Show QR' })).toBeVisible()
  },
}

export const ConstructedTable: Story = {
  args: { view: viewOf(tableOf([ana({ deck: 'Red Burn' })], { format: 'constructed' })) },
  play: async () => {
    await expect(screen.getAllByRole('region', { name: /^Seat/ })).toHaveLength(2)
  },
}

/** Everything the start can wait for, each as the page says it. */
const START_WAITS = {
  few: [ana(), empty(2, 'closed'), empty(3, 'closed'), empty(4, 'closed')],
  open: [ana(), ben(), cleo()],
  away: [ana(), ben(), cleo({ connected: false }), empty(4, 'closed')],
  deck: [ana(), ben(), cleo({ deck: null, ready: false }), empty(4, 'closed')],
  ready: [ana(), ben({ ready: false }), cleo(), empty(4, 'closed')],
}
type StartWait = keyof typeof START_WAITS

function startWait(why: StartWait, you: number, says: string): Story {
  return {
    args: { view: viewOf(tableOf(START_WAITS[why], { you })) },
    play: async () => {
      await expect(screen.getByRole('status')).toHaveTextContent(says)
    },
  }
}
export const WaitsForPlayers = startWait('few', 1, 'Waiting for a second player.')
export const WaitsForASeat = startWait('open', 2, 'Waiting for someone to take seat 4.')
export const WaitsForSomeoneAway: Story = {
  ...startWait('away', 1, 'Waiting for Cleo to reconnect.'),
  play: async () => {
    await expect(screen.getByRole('status')).toHaveTextContent('Waiting for Cleo to reconnect.')
    for (const text of ['Lands and dragons', 'Ready', 'Not connected']) {
      await expect(seat(3).getByText(text)).toBeVisible()
    }
    await expect(seat(2).getByText('Connected')).toBeVisible()
  },
}
export const WaitsForADeck = startWait('deck', 3, 'Waiting for you to choose a deck.')
export const WaitsForReady = startWait('ready', 1, 'Waiting for Ben to be ready.')

const full = [ana(), ben(), cleo(), computer(4, STARTERS.vivi)]

/** A player opens their own deck and a computer's. Another person's shows its name only. */
async function opensOwnAndComputerDecks() {
  const open = screen.getAllByRole('button', { name: /^View deck/ })
  await expect(open.map((view) => view.getAttribute('aria-label'))).toEqual([
    'View deck: Your deck',
    'View deck: Vivi’s deck',
  ])
  for (const { seat: number, deck } of full) {
    await expect(seat(number).getByText(deck!, { selector: 'span' })).toBeVisible()
  }
}

export const FullTableReady: Story = {
  args: { view: viewOf(tableOf(full)) },
  play: async () => {
    await opensOwnAndComputerDecks()
    await press('Start game')
    await expect(
      await screen.findByRole('progressbar', { name: 'Dealing opening hands' }),
    ).toBeVisible()
    await expect(button('Close table')).toBeEnabled()
  },
}

export const HostDownloading: Story = {
  args: {
    view: viewOf(tableOf(full, { stage: 'starting' }), {
      screen: 'dealing',
      downloadWaiting: true,
    }),
  },
  play: async () => {
    await screen.findByRole('progressbar', { name: 'Dealing opening hands' })
    await expect(screen.getByText('Still downloading game files…')).toBeVisible()
    await expect(button('Close table')).toBeEnabled()
  },
}

export const WaitsForTheHost: Story = {
  args: { view: viewOf(tableOf(full, { you: 2 })) },
  play: opensOwnAndComputerDecks,
}

export const HostAway: Story = {
  args: {
    view: viewOf(
      tableOf([ana({ connected: false }), ben(), cleo()], { you: 2, hostGraceMs: 600_000 }),
    ),
  },
  play: async () => {
    await expect(screen.getByText(/The table closes after 10 minutes/)).toBeVisible()
  },
}

/** Nothing can be sent, so nothing can be pressed but leaving. */
export const ConnectionDropped: Story = {
  args: { view: viewOf(tableOf(full, { you: 2 }), { link: 'retrying' }) },
  play: async () => {
    await expect(screen.getByRole('alert')).toHaveTextContent('Getting it back')
    await expect(button('I’m not ready, seat 2')).toBeDisabled()
    await expect(button('Leave table')).toBeEnabled()
  },
}

export const WaitingForHost: Story = {
  args: { view: viewOf(null, { link: 'retrying', hostUnavailable: true }) },
  play: async () => {
    const exit = () => screen.getByRole('link', { name: 'Play with friends' })
    await expect(screen.getByRole('heading', { name: 'Host unavailable' })).toBeVisible()
    await expect(exit()).toHaveAttribute('href', '/play/friends')
    session.show({
      table: tableOf(full, { you: 2, stage: 'starting', game: 1 }),
      screen: 'dealing',
    })
    await waitFor(() => expect(button('Leave table')).toBeEnabled())
    session.show({ table: tableOf(full, { you: 2 }), screen: 'lobby' })
    await waitFor(() => expect(button('I’m not ready, seat 2')).toBeDisabled())
    await expect(screen.getByText(/Forge will keep trying/)).toBeVisible()
    await expect(exit()).toHaveAttribute('href', '/play/friends')
    session.show({ link: 'open', hostUnavailable: false })
    await waitFor(() => expect(screen.queryByText(/Forge will keep trying/)).toBeNull())
    await expect(button('I’m not ready, seat 2')).toBeEnabled()
  },
}

export const Connecting: Story = { args: { view: viewOf(null, { link: 'connecting' }) } }

export const Dealing: Story = {
  args: {
    view: viewOf(tableOf(full, { you: 2, stage: 'starting', game: 1 }), { screen: 'dealing' }),
  },
}

export const RestoreFailed: Story = {
  args: { view: viewOf(playing([ana(), ben()]), { screen: 'dealing', recovery: 'failed' }) },
  play: async () => {
    await expect(button('Try again')).toBeVisible()
    await press('Stop game')
    const question = within(await screen.findByRole('dialog'))
    await userEvent.click(question.getByRole('button', { name: 'Keep playing' }))
    await expect(session.stopGame).not.toHaveBeenCalled()
  },
}

const savedSeat: NonNullable<TableSession['savedSeat']> = {
  code: 'b'.repeat(40),
  as: 1,
  host: 'Ana',
  seat: 2,
  game: 3,
  format: 'commander',
}

export const ReturnToSavedSeatDuringOutage: Story = {
  render: () => (
    <OpenTable
      create={fn()}
      onCreated={fn()}
      canUseSavedDecks={false}
      savedSeat={savedSeat}
      returnOnly
    />
  ),
  play: async () => {
    const saved = within(screen.getByRole('region', { name: 'Your saved seat' }))
    await expect(saved.getByRole('heading', { name: 'Ana’s table' })).toBeVisible()
    await expect(saved.getByRole('button', { name: 'Return to seat 2' })).toBeEnabled()
    await expect(screen.queryByRole('heading', { name: 'Open a private table' })).toBeNull()
  },
}

export const ReturnToSavedTable: Story = {
  render: () => (
    <OpenTable
      create={fn()}
      onCreated={fn()}
      savedHostCode={'a'.repeat(40)}
      discard={async () => true}
      canUseSavedDecks={false}
    />
  ),
  play: async () => {
    await expect(button('Resume table')).toBeVisible()
    await press('Close table')
    const question = within(await screen.findByRole('dialog'))
    await userEvent.click(question.getByRole('button', { name: 'Keep table' }))
    await expect(button('Resume table')).toBeVisible()
  },
}

/** Back at the table while the others still play. */
export const GameStillRunning: Story = {
  args: { view: viewOf(playing([ana(), ben({ connected: false }), cleo()])) },
  play: async () => {
    await expect(screen.queryByRole('button', { name: /^(Choose|Change): / })).toBeNull()
    await press('Remove Ben from seat 2')
    await expect(screen.getByText(/lose this game and their seat/)).toBeVisible()
    const away = session.snapshot().table
    session.show({ table: playing([ana(), ben(), cleo()]) })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(session.remove).not.toHaveBeenCalled()
    session.show({ table: away })
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Ben from seat 2' }))
    await press('Remove Ben')
    await expect(session.remove).toHaveBeenCalledWith(2)
  },
}

const LAST: Record<string, LastGame> = {
  won: { how: 'won', game: 1, name: 'Ana' },
  draw: { how: 'draw', game: 1 },
  stopped: { how: 'stopped', game: 1 },
  reloaded: { how: 'host-reloaded', game: 1 },
  failed: { how: 'failed', game: 1, refused: { name: 'Cleo', deck: 'Lands and dragons' } },
  broken: { how: 'failed', game: 1, begun: true, refused: null },
}

function after(last: LastGame, says: string): Story {
  return {
    play: async () => {
      await expect(screen.getByText(says)).toBeVisible()
    },
    args: {
      view: viewOf(
        tableOf([ana(), ben({ ready: false }), cleo({ ready: false }), full[3]!], {
          game: 1,
          last,
        }),
      ),
    },
  }
}
export const LastGameWon = after(LAST['won']!, 'Ana won the last game.')
export const LastGameDrawn = after(LAST['draw']!, 'The last game was a draw.')
export const LastGameStopped = after(
  LAST['stopped']!,
  'The host stopped the last game, so nobody won.',
)
export const LastGameLostWithTheHostPage = after(
  LAST['reloaded']!,
  'The last game ended when the host’s page reloaded. Nobody won.',
)
export const LastGameFailedWithADeck = after(
  LAST['failed']!,
  'The last game could not start with Cleo’s deck, Lands and dragons.',
)
export const LastGameBroke = after(
  LAST['broken']!,
  'The last game broke and could not go on, so nobody won. Everyone kept their seat and deck.',
)

const ENDS: TableEnd[] = [
  ...(Object.keys(TABLE_CLOSE) as TableCloseReason[]),
  'lost',
  'hostUnavailable',
]

/** Every way a table ends, one after the other in the same page. */
export const Ended: StoryObj<Args & { end: TableEnd }> = {
  args: { end: 'hostLeft', view: viewOf(tableOf(full, { you: 2 })) },
  argTypes: { end: { control: 'select', options: ENDS } },
  loaders: [
    ({ args }) => {
      session = fakeSession({ ...args.view, link: 'over', end: args.end })
      return { session }
    },
  ],
  play: async ({ args }) => {
    const again = ['full', 'started', 'elsewhere', 'protocol', 'lost', 'hostUnavailable']
    const wrong: string[] = []
    for (const you of [1, 2]) {
      for (const end of ENDS) {
        session.show({ end, table: tableOf(full, { you }) })
        const { title, text } = ending(end, you === 1)
        const step = again.includes(end) ? 'button' : end === 'hosting' ? undefined : 'a'
        await waitFor(() => {
          const page = screen.getByRole('main')
          if (
            page.querySelector('h1')?.textContent !== title ||
            page.querySelector('h1 + p')?.textContent !== text ||
            page.querySelector('h1 ~ button, h1 ~ a')?.localName !== step
          ) {
            throw new Error('Not shown yet')
          }
        }).catch(() => wrong.push(`${end} for seat ${you}`))
      }
    }
    await expect(wrong).toEqual([])
    session.show({ end: args.end, table: args.view.table })
  },
}

async function openMenu() {
  await userEvent.click(screen.getByRole('button', { name: 'Board options' }))
}

export const ReconnectAsHost: Story = {
  args: {
    view: viewOf(playing([ana(), ben({ connected: false }), cleo(), full[3]!]), {
      screen: 'game',
      nearby: { state: 'direct', count: 1 },
    }),
  },
  play: async () => {
    const stream = document.createElement('canvas').captureStream()
    const request = spyOn(navigator.mediaDevices, 'getUserMedia').mockResolvedValue(stream)
    try {
      await openMenu()
      await press('Forge Nearby')
      await userEvent.click(await screen.findByRole('button', { name: 'Show code for Ben' }))
      await expect(await screen.findByAltText('Forge Nearby reconnect code')).toBeVisible()
      await expect(session.pairNearby).toHaveBeenCalledWith(2, 1, expect.any(Function))
      await expect(request).not.toHaveBeenCalled()
      await press('Scan reply')
      await waitFor(() => expect(request).toHaveBeenCalledOnce())
      session.show({ table: playing([ana(), ben(), cleo(), full[3]!]) })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await waitFor(() => expect(stream.active).toBe(false))
    } finally {
      request.mockRestore()
      stream.getTracks().forEach((t) => t.stop())
    }
  },
}

export const ReconnectAsGuest: Story = {
  args: {
    view: viewOf(playing([ana(), ben(), cleo(), full[3]!], { you: 2 }), {
      screen: 'game',
      link: 'retrying',
      rejoining: true,
      nearby: { state: 'available', count: 0 },
    }),
  },
  play: async () => {
    const request = spyOn(navigator.mediaDevices, 'getUserMedia').mockRejectedValue(
      new DOMException('Denied', 'NotAllowedError'),
    )
    try {
      await press('Forge Nearby')
      await userEvent.click(await screen.findByRole('button', { name: 'Scan host code' }))
      await expect(await screen.findByText(/Camera unavailable/)).toBeVisible()
      await press('Try again')
      await expect(button('Scan host code')).toBeEnabled()
      await expect(request).toHaveBeenCalledOnce()
    } finally {
      request.mockRestore()
    }
  },
}

export const ReconnectSavedSeatDuringOutage: Story = {
  args: {
    view: viewOf(null, { link: 'retrying' }),
    savedSeat,
  },
  play: async () => {
    const request = spyOn(navigator.mediaDevices, 'getUserMedia').mockRejectedValue(
      new DOMException('Denied', 'NotAllowedError'),
    )
    try {
      await expect(
        screen.getByRole('heading', { name: 'Reconnecting to Ana’s table' }),
      ).toBeVisible()
      await press('Forge Nearby')
      await userEvent.click(await screen.findByRole('button', { name: 'Scan host code' }))
      await expect(session.pairNearby).toHaveBeenCalledWith(2, 3, expect.any(Function))
      await waitFor(() => expect(request).toHaveBeenCalledOnce())
    } finally {
      request.mockRestore()
    }
  },
}

export const ReconnectPlayerDuringOutage: Story = {
  args: {
    view: viewOf(playing([ana(), ben({ connected: false }), cleo(), full[3]!]), {
      screen: 'game',
      nearby: { state: 'available', count: 0 },
      forwardingUnavailable: true,
    }),
  },
  play: async () => {
    const nearby = button('Forge Nearby')
    await expect(nearby.closest('[role="alert"]')).toHaveTextContent('The server is unavailable')
    await userEvent.click(nearby)
    await expect(await screen.findByRole('button', { name: 'Show code for Ben' })).toBeVisible()
  },
}

/** The three ways out of a game read differently and each asks first. */
export const InGameAsHost: Story = {
  args: {
    view: viewOf(playing([ana(), ben({ connected: false }), cleo(), full[3]!]), { screen: 'game' }),
  },
  play: async () => {
    for (const [item, title, act] of [
      ['Concede', 'Concede this game?', 'concede'],
      ['Stop game', 'Stop the game for everyone?', 'stopGame'],
      ['Close table', 'Close the table for everyone?', 'leave'],
      ['Remove Ben from seat 2', 'Remove Ben?', 'remove'],
    ] as const) {
      await openMenu()
      await press(item)
      const dialog = within(await screen.findByRole('dialog', { name: title }))
      await expect(session[act]).not.toHaveBeenCalled()
      await userEvent.click(dialog.getByRole('button', { name: /^(Concede|Stop|Close|Remove) \w/ }))
      await expect(session[act]).toHaveBeenCalledOnce()
    }
  },
}

export const InGameAsGuest: Story = {
  args: {
    view: viewOf(playing([ana(), ben(), cleo(), full[3]!], { you: 2 }), { screen: 'game' }),
  },
  play: async () => {
    await openMenu()
    await expect(screen.queryByRole('button', { name: /Stop game|Remove/ })).toBeNull()
    await press('Leave table')
    await expect(await screen.findByRole('dialog', { name: 'Leave the table?' })).toBeVisible()
    await press('Stay')
    await openMenu()
    await press('Concede')
    await expect(await screen.findByRole('dialog', { name: 'Concede this game?' })).toBeVisible()
    session.show({ table: playing([ana(), ben(), cleo(), full[3]!], { you: 2, game: 2 }) })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(session.concede).not.toHaveBeenCalled()
  },
}

/** The board stays when the table ends under it, and says why. */
export const TableEndedDuringTheGame: Story = {
  args: {
    view: viewOf(playing([ana(), ben()], { you: 2 }), {
      screen: 'game',
      link: 'over',
      end: 'hostLeft',
    }),
  },
  play: async () => {
    await expect(screen.getByRole('alert')).toHaveTextContent('The host left.')
    await expect(screen.queryByRole('progressbar')).toBeNull()
    await expect(button('Close the board')).toBeVisible()
  },
}

/** Any card makes the live store tell the board to read it again. */
function publishBoard() {
  greStore.seedCardMeta(new Map([[1, { grpId: 1, name: 'Forest' }]]))
}

/** Whatever a guest answers before the host has dealt them back in is lost, so nothing can be answered. */
export const RejoiningTheGame: Story = {
  args: {
    view: viewOf(playing([ana(), ben()], { you: 2 }), { screen: 'game' }),
  },
  beforeEach: () => {
    const dealt = { ...openingHandBoard(), boardReady: true }
    const board = spyOn(greStore, 'snapshot').mockReturnValue(dealt)
    publishBoard()
    return () => {
      board.mockRestore()
      publishBoard()
    }
  },
  play: async () => {
    await waitFor(() => expect(button('Keep hand')).toBeEnabled())
    session.show({ rejoining: true })
    await expect(await screen.findByRole('alert')).toHaveTextContent('Waiting for Ana’s browser')
    await expect(screen.queryByRole('button', { name: 'Keep hand' })).toBeNull()
    await openMenu()
    await press('Concede')
    const dialog = within(await screen.findByRole('dialog', { name: 'Concede this game?' }))
    const confirm = dialog.getByRole('button', { name: /^Concede/ })
    await expect(confirm).toBeDisabled()
    session.show({ rejoining: false })
    await waitFor(() => expect(confirm).toBeEnabled())
  },
}

/** The board stays up after the last turn, until the person goes back to the table. */
export const FinishedGame: Story = {
  args: {
    view: viewOf(tableOf([ana(), ben({ ready: false })], { game: 1, last: LAST['won']! }), {
      screen: 'game',
      forwardingUnavailable: true,
    }),
  },
  beforeEach: () => {
    const board = spyOn(greStore, 'snapshot').mockReturnValue(outcomeBoard())
    publishBoard()
    return () => {
      board.mockRestore()
      publishBoard()
    }
  },
  play: async () => {
    const outcome = within(
      await screen.findByRole('dialog', { name: 'Victory' }, { timeout: 10_000 }),
    )
    await expect(screen.queryByText(/Your game is still open/)).toBeNull()
    await userEvent.click(outcome.getByRole('heading', { name: 'Victory' }))
    await userEvent.click(outcome.getByRole('button', { name: 'Back to the table' }))
    await expect(screen.getByText('Ana won the last game.')).toBeVisible()
  },
}

function open(result: CreateTableResult) {
  const onCreated = fn()
  const create = fn<CreateTableFn>(async () => result)
  return {
    render: ({ canUseSavedDecks }: Args) => (
      <OpenTable create={create} onCreated={onCreated} canUseSavedDecks={canUseSavedDecks} />
    ),
    create,
    onCreated,
  }
}

const opens = open({ code: 'a'.repeat(32) })
export const OpenATable: Story = {
  render: opens.render,
  play: async () => {
    const how = screen.getByText('How hosting works')
    const detail = screen.getByText(/Someone using developer tools/)
    await expect(detail).not.toBeVisible()
    await userEvent.click(how)
    await expect(detail).toBeVisible()
    await userEvent.click(how)
    await expect(button('Open table')).toBeDisabled()
    await userEvent.click(screen.getByRole('radio', { name: /Constructed/ }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Your name' }), 'Ana')
    await press('Open table')
    await waitFor(() => expect(opens.onCreated).toHaveBeenCalledWith('a'.repeat(32)))
    await expect(opens.create).toHaveBeenCalledWith('constructed', 'Ana')
  },
}

/** The host's browser runs the game, so Firefox gets a word before a table that can seat four. */
export const OpenATableInFirefox: Story = {
  render: opens.render,
  beforeEach: () => {
    const agent = spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
    )
    return () => agent.mockRestore()
  },
  play: async () => {
    const hint = /hosting in Firefox/
    await expect(screen.getByText(hint)).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: /Constructed/ }))
    await expect(screen.queryByText(hint)).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: /^Commander/ }))
  },
}

/** A phone or tablet may host, and its player learns what keeps the game going. */
export const OpenATableOnAPhone: Story = {
  render: opens.render,
  beforeEach: () => {
    const agent = spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36',
    )
    return () => agent.mockRestore()
  },
  play: async () => {
    for (const format of [/Constructed/, /Limited/, /^Commander/]) {
      await userEvent.click(screen.getByRole('radio', { name: format }))
      await expect(screen.getByText(/hosting on a phone or tablet/)).toBeVisible()
    }
  },
}

const busy = open({ problem: 'busy', code: 'b'.repeat(32) })
export const AlreadyHosting: Story = {
  render: busy.render,
  play: async () => {
    await userEvent.type(screen.getByRole('textbox', { name: 'Your name' }), 'Ana')
    await press('Open table')
    await userEvent.click(await screen.findByRole('button', { name: 'Go to your table' }))
    await expect(busy.onCreated).toHaveBeenCalledWith('b'.repeat(32))
  },
}

export const NearbyFirstGuest: Story = {
  args: {
    view: viewOf(tableOf([ana()], { groupStart }), {
      forwardingUnavailable: true,
      nearby: { state: 'available', count: 0 },
    }),
  },
  play: async () => {
    const request = spyOn(navigator.mediaDevices, 'getUserMedia').mockRejectedValue(new Error())
    try {
      await expect(screen.getByRole('alert')).toHaveTextContent('The server is unavailable')
      await expect(screen.queryByLabelText('Invite link')).toBeNull()
      await expect(screen.queryByRole('button', { name: 'Show QR' })).toBeNull()
      await expect(screen.queryByRole('button', { name: 'Allow Forge Nearby' })).toBeNull()
      await press('Invite nearby')
      await expect(session.inviteNearby).not.toHaveBeenCalled()
      await userEvent.click(await screen.findByRole('button', { name: 'Show code' }))
      await expect(await screen.findByAltText('Forge Nearby invite code')).toBeVisible()
      await expect(request).not.toHaveBeenCalled()
      await press('Scan reply')
      await waitFor(() => expect(request).toHaveBeenCalledOnce())
    } finally {
      request.mockRestore()
    }
  },
}

export const NearbyScannedGuest: Story = {
  args: {
    joinedNearby: true,
    view: viewOf(tableOf([ana(), ben()], { format: 'constructed', you: 2 }), {
      nearby: { state: 'direct', count: 1 },
    }),
  },
  play: async () => {
    await expect(screen.queryByRole('button', { name: 'Show QR' })).toBeNull()
    session.show({ link: 'retrying' })
    await expect(await screen.findByText(/ask the host to remove your seat/)).toBeVisible()
    await expect(screen.getByRole('link', { name: 'Back to private tables' })).toHaveAttribute(
      'href',
      '/play/friends',
    )
  },
}
