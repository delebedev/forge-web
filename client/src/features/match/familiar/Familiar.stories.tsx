import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactElement } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { SavedMessages } from '@engine/testing/saved-messages'
import counterOrServo from '@engine/testing/saved-messages/fabricate-counter-or-servo.json'
import fleshgorger from '@engine/testing/saved-messages/life-or-discard-cost.json'
import targets from '@engine/testing/saved-messages/graveyard-targets.json'
import { authStore } from '@shared/auth/auth'
import { openSavedMatch, SavedMatchBoard } from '@features/match/catalogue/SavedMessagesStory'
import { BoardFamiliar } from './BoardFamiliar'
import { BODY, BODY_OFFSET } from './sprite'

const letter = {
  id: 'letter-1',
  title: 'Know Your Bracket',
  body: "Open a deck's list when you set up a Commander game to see its <b>minimum bracket</b>. Click it to see why.",
  flavor: 'They put me in bracket one. I ate the bracket.',
}

type Reply = () => Response | Promise<Response>
let letters: Reply
let asked: string[]
let devices: (string | null)[]

const meta = {
  title: 'Gameplay/Familiar',
  id: 'familiar',
  parameters: {
    layout: 'fullscreen',
    controls: { disable: true },
    docs: {
      description: {
        component:
          'Gingerbrute brings a letter to a live board fed by saved engine messages (docs/saved-engine-messages.md).',
      },
    },
  },
  beforeEach: async () => {
    letters = () => Response.json([letter])
    asked = []
    devices = []
    sessionStorage.removeItem('forgeweb:familiar:visited')
    const fetch = window.fetch
    window.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(
          String(input instanceof Request ? input.url : input),
          location.href,
        )
        if (pathname === '/api/auth/me') {
          return Response.json({ playerId: '11111111-1111-4111-8111-111111111111', guest: true })
        }
        if (!pathname.startsWith('/api/letters')) {
          return fetch.call(window, input, init)
        }
        asked.push(`${init?.method ?? 'GET'} ${pathname}`)
        devices.push(new Headers(init?.headers).get('X-Device-Id'))
        return pathname === '/api/letters' ? letters() : new Response(null, { status: 204 })
      },
      { preconnect: () => {} },
    )
    await waitFor(() => expect(authStore.ready).toBe(true))
    authStore.setAuthenticated({ id: 'player-1', name: 'Player' })
    return () => {
      window.fetch = fetch
      authStore.clear()
    }
  },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>
type Mount = (ui: ReactElement) => Promise<unknown>

async function openBoard(mount: Mount, file: unknown, matchId?: string) {
  if (!matchId) {
    sessionStorage.removeItem('forgeweb:familiar:visited')
  }
  const match = openSavedMatch(file as SavedMessages, { beforeReply: true })
  await mount(
    <SavedMatchBoard
      key={crypto.randomUUID()}
      match={match}
      visitor={(board) => (
        <BoardFamiliar board={{ ...board, currentMatchId: matchId ?? 'game-1' }} />
      )}
    />,
  )
  return match
}

const familiar = () => document.querySelector<HTMLElement>('[data-familiar]')
const phase = (name: string) =>
  waitFor(() => expect(familiar()).toHaveAttribute('data-familiar', name), { timeout: 12_000 })
const gone = () => waitFor(() => expect(familiar()).toBeNull(), { timeout: 12_000 })

/** Every enabled control of the board, and those of them that he or his letter lies on. */
function controls() {
  const all = [
    ...document.querySelectorAll<HTMLElement>('[data-board] :is(button,a,[role=button]):enabled'),
  ].filter((el) => !el.closest('[data-familiar]') && el.checkVisibility())
  const covered = all.filter((el) => {
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return top?.closest('[data-familiar]')
  })
  return { count: all.length, covered }
}

/** He may need a moment to make way for what the board has just shown. */
const expectNothingCovered = () =>
  waitFor(
    async () => {
      const { count, covered } = controls()
      await expect(count).toBeGreaterThan(3)
      await expect(covered).toEqual([])
    },
    { timeout: 5000 },
  )

async function takeLetter() {
  const him = within(familiar()!)
  await userEvent.click(him.getByRole('button', { name: 'Take the letter from Gingerbrute' }))
  const sheet = await him.findByRole('dialog', { name: letter.title })
  await waitFor(() => expect(sheet).toBeVisible())
  await waitFor(() => expect(sheet.getAnimations()).toEqual([]))
  return sheet
}

/** Passes priority with the Space key, pressed only while he is in this phase. The board may not take keys at once. */
const passWithSpace = (answers: () => Promise<unknown[]>, during?: string) =>
  waitFor(
    async () => {
      if ((await answers()).length === 0) {
        await expect(familiar()?.getAttribute('data-familiar') ?? undefined).toBe(during)
        await userEvent.keyboard(' ')
      }
      await expect(await answers()).toHaveLength(1)
    },
    { timeout: 5000 },
  )

type Area = { left: number; top: number; width: number; height: number }

/** Puts something on the table, below him and his letter: a choice if it is `possible`, otherwise a card. */
function put(className: string, area: Area) {
  const element = document.createElement('button')
  element.className = className
  Object.assign(element.style, {
    position: 'absolute',
    margin: 0,
    left: `${area.left}px`,
    top: `${area.top}px`,
    width: `${area.width}px`,
    height: `${area.height}px`,
  })
  document.querySelector('#game')!.append(element)
  return element
}

const boardArea = () => document.querySelector('[data-board]')!.getBoundingClientRect()
const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Where his body is drawn. The button on it is there only while he waits. */
function bodyBox() {
  const drawing = familiar()!.querySelector('canvas')!.getBoundingClientRect()
  return new DOMRect(
    drawing.x + drawing.width / 2 + BODY_OFFSET.x,
    drawing.y + drawing.height / 2 + BODY_OFFSET.y,
    BODY.w,
    BODY.h,
  )
}
/** Whether any of him is drawn inside his body's box. */
function drawn() {
  const canvas = familiar()!.querySelector('canvas')!
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  return data.some((value, i) => i % 4 === 3 && value > 200)
}

export const Visit: Story = {
  name: 'A visit',
  parameters: {
    modes: {
      'reduced motion': { prefersReducedMotion: 'reduce' },
      phone: { viewport: { width: 360, height: 740 }, prefersReducedMotion: 'reduce' },
    },
  },
  play: async ({ mount }) => {
    await openBoard(mount, fleshgorger)
    await phase('waiting')
    await expect(document.activeElement).toBe(document.body)
    await expectNothingCovered()
    await expect(asked).toEqual(['GET /api/letters'])

    // A mouse click leaves the focus with the card that had it.
    const card = document.querySelector<HTMLElement>('#hand button')!
    card.focus()
    const sheet = await takeLetter()
    await expect(card).toHaveFocus()
    await waitFor(() =>
      expect(asked).toEqual(['GET /api/letters', 'POST /api/letters/letter-1/read']),
    )
    // The letter is text, whatever it holds.
    await expect(sheet).toHaveTextContent(letter.body)
    await expect(sheet.querySelector('b')).toBeNull()
    const box = sheet.getBoundingClientRect()
    await expect(box.left).toBeGreaterThanOrEqual(0)
    await expect(box.right).toBeLessThanOrEqual(window.innerWidth)
    // On a phone there is no room beside the creatures, but every way to act stays in reach.
    const { covered } = controls()
    await expect(covered.filter((el) => el.matches('.possible,#hand *,footer *'))).toEqual([])

    await userEvent.click(within(sheet).getByRole('button', { name: 'Feed it to him' }))
    await gone()
  },
}

export const Keyboard: Story = {
  name: 'By keyboard',
  parameters: { modes: { 'reduced motion': { prefersReducedMotion: 'reduce' } } },
  play: async ({ mount }) => {
    await openBoard(mount, fleshgorger)
    await phase('waiting')
    const him = within(familiar()!)
    him.getByRole('button', { name: 'Take the letter from Gingerbrute' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(him.getByRole('button', { name: 'Feed it to him' })).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await gone()
    await expect(document.activeElement).toBe(document.body)
  },
}

export const Shortcut: Story = {
  name: 'Space while he comes and waits',
  play: async ({ mount }) => {
    for (const until of ['running', 'waiting']) {
      const { answers } = await openBoard(mount, fleshgorger)
      await phase(until)
      await passWithSpace(answers, until)
    }
  },
}

export const ShortcutWithLetter: Story = {
  name: 'Space while the letter is open and he leaves',
  play: async ({ mount }) => {
    for (const until of ['open', 'leaving']) {
      const { answers } = await openBoard(mount, fleshgorger)
      await phase('waiting')
      const sheet = await takeLetter()
      if (until === 'leaving') {
        await userEvent.click(within(sheet).getByRole('button', { name: 'Feed it to him' }))
      }
      await phase(until)
      await passWithSpace(answers, until)
    }
  },
}

export const Decisions: Story = {
  name: 'A decision comes up beside him',
  play: async ({ mount }) => {
    // Under an open letter.
    const targeting = await openBoard(mount, targets)
    await phase('waiting')
    await takeLetter()
    targeting.reply()
    await waitFor(() => expect(targeting.board.getSnapshot().prompt).toBeTruthy())
    await expectNothingCovered()

    // Where he stands; its answer goes out as without him.
    const choosing = await openBoard(mount, counterOrServo)
    await phase('waiting')
    choosing.reply()
    const servo = await within(document.body).findByRole('button', { name: /Servo/ })
    await expectNothingCovered()
    const before = (await choosing.answers()).length
    await userEvent.click(servo)
    await waitFor(async () => expect((await choosing.answers()).length).toBeGreaterThan(before))
  },
}

export const LetterMakesWay: Story = {
  name: 'The letter makes way',
  play: async ({ mount }) => {
    await openBoard(mount, fleshgorger)
    await phase('waiting')
    const sheet = await takeLetter()
    // A choice appears right where the letter lies.
    const { left, top, width } = sheet.getBoundingClientRect()
    const choice = put('possible', { left, top, width, height: 60 })
    await expect(controls().covered).toContain(choice)
    await expectNothingCovered()
    choice.remove()

    // The window becomes narrower than the letter's place.
    const board = document.querySelector<HTMLElement>('[data-board]')!
    board.style.width = `${sheet.getBoundingClientRect().left + 40}px`
    const inside = () => {
      const [letterBox, boardBox] = [sheet.getBoundingClientRect(), board.getBoundingClientRect()]
      return letterBox.left >= boardBox.left && letterBox.right <= boardBox.right
    }
    await expect(inside()).toBe(false)
    await waitFor(() => expect(inside()).toBe(true), { timeout: 5000 })
  },
}

export const HeMakesWay: Story = {
  name: 'He makes way',
  play: async ({ mount }) => {
    await openBoard(mount, fleshgorger)
    await phase('waiting')
    // A choice appears right where he stands, first while he waits, then while the player reads.
    let choice = put('possible', bodyBox())
    await expect(controls().covered).toContain(choice)
    await waitFor(() => expect(overlaps(bodyBox(), choice.getBoundingClientRect())).toBe(false), {
      timeout: 5000,
    })
    await phase('waiting')
    choice.remove()
    await takeLetter()

    // Cards fill the table: he still leaves the choice free.
    const { width, height } = boardArea()
    const cards = put('card', { left: 0, top: 0, width: width - 1, height: height - 1 })
    choice = put('possible', bodyBox())
    await waitFor(() => expect(overlaps(bodyBox(), choice.getBoundingClientRect())).toBe(false), {
      timeout: 5000,
    })
    await expect(drawn()).toBe(true)

    // Choices fill it: he is not drawn until they are gone, though the cards stay.
    const choices = put('possible', { left: 0, top: 0, width: width - 1, height: height - 1 })
    await waitFor(() => expect(drawn()).toBe(false), { timeout: 5000 })
    choices.remove()
    choice.remove()
    await waitFor(() => expect(drawn()).toBe(true), { timeout: 5000 })
    cards.remove()
  },
}

export const NoRoomForLetter: Story = {
  name: 'No room for the letter',
  play: async ({ mount }) => {
    await openBoard(mount, fleshgorger)
    await phase('waiting')
    const body = bodyBox()
    const { width, height } = boardArea()
    put('possible', { left: 0, top: 0, width: body.left - 10, height })
    put('possible', { left: 0, top: 0, width, height: body.top - 10 })
    await userEvent.click(
      within(familiar()!).getByRole('button', { name: 'Take the letter from Gingerbrute' }),
    )
    await gone()
    await expect(asked).toEqual(['GET /api/letters'])
  },
}

export const Ignored: Story = {
  name: 'Ignored, he comes again in the next game',
  play: async ({ mount }) => {
    const setInterval = window.setInterval
    // His looks at the board also count his stay: half a minute passes in two seconds.
    window.setInterval = ((run: () => void, ms: number) =>
      setInterval(run, ms === 250 ? 16 : ms)) as typeof window.setInterval
    try {
      await openBoard(mount, fleshgorger)
      await phase('waiting')
      await gone()
    } finally {
      window.setInterval = setInterval
    }
    await expect(asked).toEqual(['GET /api/letters'])

    // The same game after a reload.
    const { answers } = await openBoard(mount, fleshgorger, 'game-1')
    await passWithSpace(answers)
    await expect(asked).toEqual(['GET /api/letters'])

    await openBoard(mount, fleshgorger, 'game-2')
    await phase('running')
    await expect(asked).toEqual(['GET /api/letters', 'GET /api/letters'])
  },
}

export const NoLetter: Story = {
  name: 'No letter, no change',
  play: async ({ mount }) => {
    const replies: Reply[] = [
      () => new Promise(() => {}),
      () => new Response(null, { status: 500 }),
      () => new Response(null, { status: 401 }),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ]
    for (const reply of replies) {
      letters = reply
      asked = []
      const { answers } = await openBoard(mount, fleshgorger)
      await waitFor(() => expect(asked).toEqual(['GET /api/letters']), { timeout: 5000 })
      await passWithSpace(answers)
      await expect(familiar()).toBeNull()
      await expect(authStore.isAuthenticated).toBe(true)
    }
  },
}

export const SignedOut: Story = {
  name: 'Signed out, a letter to the browser',
  play: async ({ mount }) => {
    authStore.clear()
    await openBoard(mount, fleshgorger)
    await phase('waiting')
    await expectNothingCovered()
    const sheet = await takeLetter()
    // Signing in elsewhere meanwhile does not take the browser's letter away.
    authStore.setAuthenticated({ id: 'player-1', name: 'Player' })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Feed it to him' }))
    await phase('leaving')
    await gone()
    await expect(asked).toEqual(['GET /api/letters', 'POST /api/letters/letter-1/read'])
    const sent = new Set(devices)
    await expect([...sent]).toEqual([localStorage.getItem('forge.deviceId')])

    // A page opened at a challenge link asks only now who is there. A guest is no account; the browser still gets letters.
    authStore.player = null
    authStore.ready = false
    authStore['notify']()
    asked = []
    await openBoard(mount, fleshgorger, 'game-2')
    await phase('waiting')
    await expect(authStore.guest).toBe(true)
    await expect(asked).toEqual(['GET /api/letters'])
  },
}

export const AnotherAccount: Story = {
  name: 'Another account signs in while he waits',
  play: async ({ mount }) => {
    await openBoard(mount, fleshgorger)
    await phase('waiting')
    letters = () => Response.json([])
    authStore.setAuthenticated({ id: 'player-2', name: 'Player' })
    await waitFor(() => expect(familiar()).toBeNull())
  },
}
