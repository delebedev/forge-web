import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { AnnotationType } from '@engine/generated/gre'
import { seatMarkers } from '@engine/state/seat-state'
import { TablePeopleContext, type TablePeople } from '@features/match/people'
import { createFixture } from './fixture-builder'
import { BoardStory, type BoardStoryProps } from './BoardStory'
import {
  COMPUTER,
  tableBoard,
  tableOpeningBoard,
  tablePeople,
  tableResultBoard,
  tableTargetBoard,
} from './table-fixtures'

const targeting = tableTargetBoard()
const choose = fn(async () => true)
const targetBinding: PromptBinding | null =
  targeting.prompt?.kind === 'targets'
    ? {
        kind: 'targets',
        view: targeting.prompt,
        controls: { choose, submit: async () => true, cancel: async () => true },
      }
    : null

type TableArgs = BoardStoryProps & { people: TablePeople | null }

const meta = {
  title: 'Gameplay/Private table',
  id: 'private-table',
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  args: {
    board: tableBoard(),
    people: tablePeople(),
    onLegalAction: fn(),
    privateTable: { controls: <button type="button">Leave table</button> },
  },
  render: ({ people, ...props }) => (
    <TablePeopleContext.Provider value={people}>
      <BoardStory {...props} />
    </TablePeopleContext.Provider>
  ),
} satisfies Meta<TableArgs>

export default meta
type Story = StoryObj<typeof meta>

const plate = (root: HTMLElement, seat: number) =>
  root.querySelector<HTMLElement>(`.opponent-field[data-seat-id="${seat}"]`)

export const Names: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(plate(canvasElement, 2)).toHaveTextContent('Ada'))
    await expect(plate(canvasElement, 3)).toHaveTextContent('Bo')
    await expect(plate(canvasElement, 4)).toHaveTextContent(COMPUTER)
    await expect(canvas.getByRole('button', { name: /^Bo zones/ })).toBeInTheDocument()
    await expect(canvas.getByLabelText('Match status')).toHaveTextContent('Bo’s turn')
    // Nobody is guessed at: the board does not know which of the three it waits for.
    await canvas.findByText('An opponent is thinking', undefined, { timeout: 4000 })
    await expect(canvas.queryByText(/Your friend/)).toBeNull()
  },
}

export const Targets: Story = {
  args: { board: targeting, promptBinding: targetBinding },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    choose.mockClear()
    const ada = await canvas.findByRole('button', { name: /Target Seat 2, Ada/ })
    const stack = await canvas.findByRole('complementary', { name: 'Stack' })
    await waitFor(() => expect(stack).toHaveTextContent('Bo'))
    await expect(stack).toHaveTextContent('Ada')
    await expect(stack).not.toHaveTextContent('Seat 3')
    // A named prompt still takes the player's answer.
    await waitFor(() => expect(ada).toBeEnabled())
    await userEvent.click(ada)
    await waitFor(() =>
      expect(choose).toHaveBeenCalledWith(expect.objectContaining({ targetInstanceId: 2 })),
    )
  },
}

const LONG_NAME = 'Alexandria Starfall of Northreach'
const resourceModes = {
  desktop: { viewport: { width: 1440, height: 900 } },
  tabletPortrait: { viewport: { width: 820, height: 1180 } },
  phoneLandscape: { viewport: { width: 844, height: 390 } },
}

const seatResources = seatMarkers(
  [9, 2].map((count, i) => ({
    id: i + 1,
    type: [AnnotationType.Counter],
    affectedIds: [i === 0 ? 2 : 4],
    details: [
      { key: 'count', valueInt32: [count] },
      { key: 'counter_type', valueInt32: [3] },
    ],
  })),
  new Map([[701, { grpId: 701, name: "Atraxa, Praetors' Voice" }]]),
  [{ commanderSeatId: 1, grpId: 701, recipientSeatId: 4, damage: 19 }],
  [1, 2, 3, 4],
)

export const SeatResources: Story = {
  args: {
    board: {
      ...targeting,
      seatBoards: targeting.seatBoards!.map((seat, index) => ({
        ...seat,
        player: {
          ...seat.player,
          libraryCount: [83, 5, 71, 0][index]!,
          markers: seatResources.get(seat.player.seatId),
        },
      })),
    },
    people: {
      ...tablePeople(),
      names: new Map([
        [1, 'Denny'],
        [2, LONG_NAME],
        [3, 'Bo'],
        [4, 'Vivi'],
      ]),
    },
    promptBinding: targetBinding,
  },
  parameters: { modes: resourceModes },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const target = await canvas.findByRole('button', { name: /Target Seat 4, Vivi/ })
    await expect(
      canvas.getByRole('button', { name: new RegExp('Target Seat 2, ' + LONG_NAME) }),
    ).toBeVisible()
    for (const [id, name, value, library] of [
      [2, LONG_NAME, 9, 5],
      [4, 'Vivi', 2, 0],
    ] as const) {
      const field = plate(canvasElement, id)!
      const controls = within(field)
      const identity = controls.getByRole('button', { name: new RegExp('Target Seat ' + id) })
      const marker = await controls.findByRole('button', { name: 'Poison ' + value })
      const displayedName = [...identity.querySelectorAll<HTMLElement>('strong')].find(
        (label) => label.offsetWidth > 0,
      )!
      await expect(displayedName).toHaveTextContent(name)
      await expect(displayedName.getBoundingClientRect().width).toBeGreaterThan(20)
      await expect(marker.innerText).toMatch(new RegExp('Poison\\s+' + value))
      await expect(marker.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        identity.getBoundingClientRect().bottom,
      )
      if (matchMedia('(min-width:920px) and (min-height:590px)').matches) {
        const pile = controls.getByRole('button', {
          name: new RegExp(name + ' library, ' + library),
        })
        await expect(pile.querySelector('b')).toBeVisible()
      } else {
        const zones = controls.getByRole('button', { name: new RegExp(name + ' zones') })
        await expect(zones.innerText).toContain('Deck ' + library)
      }
    }
    const vivi = within(plate(canvasElement, 4)!)
    await expect(
      vivi.getByRole('button', { name: "Commander damage from Atraxa, Praetors' Voice 19 of 21" }),
    ).toBeVisible()
    await waitFor(() => expect(target).toBeEnabled())
    choose.mockClear()
    await userEvent.click(target)
    await waitFor(() =>
      expect(choose).toHaveBeenCalledWith(expect.objectContaining({ targetInstanceId: 4 })),
    )
  },
}

export const Away: Story = {
  args: { people: tablePeople({ away: [2] }) },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('Ada is away. The game will wait for them.')
  },
}

export const KnockedOut: Story = {
  name: 'Knocked out',
  args: { board: tableBoard({ out: [1] }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('You’re out. You can watch until the game ends.')
    await waitFor(() =>
      expect(canvasElement.querySelector('#player')).toHaveTextContent('You’re out'),
    )
    await expect(canvas.queryByRole('dialog')).toBeNull()
  },
}

export const OpeningWaitForSeveral: Story = {
  name: 'Opening wait for several',
  args: { board: tableOpeningBoard() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('heading', {
      name: 'The other players are choosing their opening hands',
    })
    await expect(canvas.getByText('You choose yours when your turn comes.')).toBeInTheDocument()
  },
}

export const OpeningWaitForOne: Story = {
  name: 'Opening wait for one',
  args: { board: tableOpeningBoard(), people: tablePeople({ computer: [3, 4] }) },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('heading', {
      name: 'Ada is choosing their opening hand',
    })
  },
}

export const SomebodyElseWon: Story = {
  name: 'Somebody else won',
  args: { board: tableResultBoard() },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement).findByRole('dialog')
    await expect(dialog).toHaveTextContent('Defeat')
    await expect(dialog).toHaveTextContent('Ada won the game.')
  },
}

export const ResultWithoutControls: Story = {
  args: { board: tableResultBoard(), privateTable: { controls: null } },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement).findByRole('dialog')
    await expect(dialog).toHaveTextContent('Ada won the game.')
    await expect(within(dialog).queryByRole('button', { name: 'View battlefield' })).toBeNull()
  },
}

export const Log: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const recent = await canvas.findByRole('complementary', { name: 'Recent plays' })
    const history = within(recent).getByRole('button', { name: 'Game log' })
    await expect(recent).not.toHaveTextContent('Ada plays Forest.')
    await userEvent.click(history)
    await expect(history).toHaveAttribute('aria-expanded', 'true')
    await expect(recent).toHaveTextContent('Ada plays Forest.')
    await userEvent.keyboard('{Escape}')
    await expect(history).toHaveAttribute('aria-expanded', 'false')
    await expect(history).toHaveFocus()
    await userEvent.click(canvas.getByRole('button', { name: 'Game menu' }))
    const options = canvas.getByRole('group', { name: 'Game menu' })
    await userEvent.click(within(options).getByRole('button', { name: 'Game log' }))
    const log = await canvas.findByRole('dialog', { name: 'Game log' })
    await expect(log).toHaveTextContent('Ada plays Forest.')
    await expect(log).toHaveTextContent(`2 damage to ${COMPUTER}.`)
  },
}

/** Combat puts its marker on the phase track right above the waiting text. */
export const WaitingInCombat: Story = {
  name: 'Waiting in combat',
  args: { board: tableBoard({ phase: 3 }), people: tablePeople({ away: [2] }) },
  parameters: {
    modes: {
      laptop: { viewport: { width: 1280, height: 720 } },
      desktop: { viewport: { width: 1440, height: 900 } },
      large: { viewport: { width: 1920, height: 1080 } },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const notice = await canvas.findByText('Ada is away. The game will wait for them.')
    const track = canvas.getByRole('navigation', { name: 'Turn phases' })
    const combat = within(track).getByText('Combat')
    // The marker hangs 3px below the track's own line.
    await expect(notice.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      combat.getBoundingClientRect().bottom + 3,
    )
    await expect(notice.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      plate(canvasElement, 2)!.getBoundingClientRect().top,
    )
    await expect(combat).toHaveAttribute('aria-current', 'step')
    await userEvent.click(canvas.getByRole('button', { name: 'Game menu' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Turn stops' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Turn stops',
    })
    const step = within(dialog).getByRole('button', { name: 'After blockers' })
    const box = step.getBoundingClientRect()
    await expect(
      step.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
    ).toBe(true)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await expect(notice).toBeVisible()
  },
}

/** A table of four with the computer only: the same board as before private tables. */
export const WithoutPeople: Story = {
  name: 'Without people',
  args: { people: null, privateTable: undefined },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const kraum = await canvas.findByText('Kraum', { selector: '[data-seat-name]' })
    await expect(kraum).toHaveAttribute('title', "Kraum, Ludevic's Opus")
    await expect(kraum).toHaveTextContent(/^Kraum$/)
    await expect(canvas.getByLabelText('Match status')).toHaveTextContent(
      'Muldrotha, the Gravetide’s turn',
    )
  },
}

function afterElimination(out: number[]): Story {
  const board = tableBoard({ active: 4, out })
  // A spell can still refer to a player who has left while it waits on the stack.
  const { stack, stackCount, targetArrows } = targeting
  return {
    args: {
      board: {
        ...board,
        stack,
        stackCount,
        targetArrows: targetArrows.map((a) => ({ ...a, to: '3' })),
      },
    },
    play: async ({ canvasElement }) => {
      if (!matchMedia('(min-width: 920px) and (min-height: 590px)').matches) {
        return
      }
      await waitFor(async () => {
        const survivor = plate(canvasElement, 4)!
        const width = survivor.parentElement!.clientWidth
        await expect(width).toBeGreaterThan(0)
        const summary = canvasElement.querySelector('#eliminated')
        await expect(summary).toBeVisible()
        for (const id of [2, 3, 4]) {
          const seat = plate(canvasElement, id)!
          if (out.includes(id)) {
            await expect(seat).not.toBeVisible()
            await expect(summary).toHaveTextContent(tablePeople().names.get(id)!)
          } else {
            await expect(Math.abs(seat.offsetWidth - width / (3 - out.length))).toBeLessThan(2)
          }
        }
        await expect(
          plate(canvasElement, 3)!.querySelector('[data-life]')!.getBoundingClientRect().width,
        ).toBe(0)
        await expect(canvasElement.querySelector('[data-kind="spell"]')).toBeNull()
      })
    },
  }
}

export const OneOpponentOut: Story = {
  ...afterElimination([3]),
  tags: ['check-render'],
}

export const TwoOpponentsOut: Story = {
  ...afterElimination([3, 2]),
  tags: ['check-render'],
}

const fixture = createFixture(4000)
const bolt = fixture.card('Lightning Bolt', { mana: '{R}', type: 'Instant', playable: true })
const cast = fixture.action('Cast Lightning Bolt', { card: bolt })

export const PressAcrossResize: Story = {
  args: {
    board: { ...tableBoard({ active: 1 }), hand: [bolt], canPass: true, legalActions: [cast] },
    onLegalAction: fn(),
  },
  play: async ({ canvasElement: root, args }) => {
    const card = await within(root).findByRole('button', { name: 'Cast Lightning Bolt' })
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    const pressAcross = async (area: HTMLElement) => {
      const box = card.getBoundingClientRect()
      const at = {
        clientX: box.left + box.width / 2,
        clientY: Math.min(box.top + box.height / 2, innerHeight - 20),
        button: 0,
        isPrimary: true,
        pointerId: 1,
      }
      // Synthetic pointer events cannot request native capture.
      const capture = card.setPointerCapture
      card.setPointerCapture = fn()
      try {
        await fireEvent.pointerDown(card, at)
        const before = area.offsetWidth
        area.style.maxWidth = '80%'
        await frame()
        await frame()
        await expect(area.offsetWidth).toBeLessThan(before)
        await fireEvent.pointerUp(card, at)
      } finally {
        card.setPointerCapture = capture
        area.style.removeProperty('max-width')
      }
    }
    await frame()
    await frame()
    await pressAcross(root.querySelector<HTMLElement>('#field')!)
    await expect(args.onLegalAction).not.toHaveBeenCalled()
    await frame()
    await frame()
    await pressAcross(plate(root, 3)!.querySelector<HTMLElement>('.row')!)
    await expect(args.onLegalAction).toHaveBeenCalledTimes(1)
    await expect(args.onLegalAction).toHaveBeenCalledWith(cast)
  },
}
