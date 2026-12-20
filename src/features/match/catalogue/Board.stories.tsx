import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { useEffect, useState } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { STALE_ACTION_NOTICE } from '@engine/runtime/action-notice'
import { HOLD_MS } from '../board/hold-to-inspect'
import { TURN_BANNER_MS } from '../board/TurnBanner'
import { BoardStory, FixtureControls } from './BoardStory'
import { unpayableCostNotice } from '@engine/runtime/action-notice'
import { OPPONENT_PLAY_HOLD_MS, OPPONENT_PLAY_SETTLE_MS } from '../board/OpponentPlay'
import {
  crowdedBoard,
  identicalTokensBoard,
  midgameBoard,
  mixedSupportBoard,
  paymentPreviewBoard,
  unpayableCostBoard,
  unpayableCostPileBoard,
  type CrowdedVariant,
} from './fixtures'
import { denseCreaturesBoard } from './dense-creatures-fixture'
import { combatBoard } from './fixtures'

type BoardStoryArgs = {
  board: BoardSnapshot
  crowdedVariant: CrowdedVariant
  onLegalAction: ReturnType<typeof fn>
}

const meta = {
  title: 'Gameplay/Board',
  id: 'board',
  parameters: { layout: 'fullscreen' },
  args: { board: midgameBoard(), crowdedVariant: 'hand and stack', onLegalAction: fn() },
  argTypes: {
    board: { control: false, table: { disable: true } },
    crowdedVariant: {
      control: { type: 'inline-radio' },
      options: ['hand and stack', 'dense support'],
    },
    onLegalAction: { table: { disable: true } },
  },
  render: (args) => <BoardStory board={args.board} onLegalAction={args.onLegalAction} />,
} satisfies Meta<BoardStoryArgs>

export default meta
type Story = StoryObj<typeof meta>

/** What a player could not reach or read in this layout; empty when the board is sound. */
function layoutProblems(board: HTMLElement): string[] {
  const box = (element: Element) => element.getBoundingClientRect()
  const named = (selector: string) =>
    [...board.querySelectorAll(selector)].map((element) => ({
      name: element.getAttribute('data-card') ?? selector,
      box: box(element),
    }))
  const problems: string[] = []
  const hand = named('[data-zone="hand"][data-owner="self"] [data-card]')
  if (hand.length === 0) {
    problems.push('no hand')
  }
  for (const card of hand) {
    if (
      card.box.width < 40 ||
      card.box.left < -1 ||
      card.box.right > window.innerWidth + 1 ||
      card.box.top > window.innerHeight - 24
    ) {
      problems.push(`hand card ${card.name} is cut off or too small`)
    }
  }
  const opponentHand = board.querySelector('[data-zone="hand"][data-owner="opponent"]')
  if (!opponentHand || box(opponentHand).width === 0 || box(opponentHand).bottom < 8) {
    problems.push("the opponent's hand is not shown")
  }
  const plates = [...board.querySelectorAll('[data-player]')].map(box)
  for (const card of named('[data-zone="battlefield"] [data-card]')) {
    const covered = plates.some(
      (plate) =>
        card.box.left < plate.right - 2 &&
        card.box.right > plate.left + 2 &&
        card.box.top < plate.bottom - 2 &&
        card.box.bottom > plate.top + 2,
    )
    if (covered) {
      problems.push(`a plate covers ${card.name}`)
    }
  }
  return problems
}

export const Midgame: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('group', { name: 'Your counters and designations' }),
    ).toHaveTextContent('Energy 3')
    await expect(
      canvas.getByRole('group', { name: "Opponent's counters and designations" }),
    ).toHaveTextContent('Poison 2')
    // At every size this story renders in, the hand is on screen and no plate covers a permanent.
    await waitFor(() => expect(layoutProblems(canvasElement)).toEqual([]))
    const trigger = canvasElement.querySelector<HTMLButtonElement>(
      'button[data-zone="graveyard"][data-owner="self"]',
    )!
    await userEvent.click(trigger)
    await expect(screen.getByRole('button', { name: 'Close Your Graveyard' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(async () => {
      await expect(screen.queryByRole('dialog', { name: /Your Graveyard/ })).not.toBeInTheDocument()
      await expect(trigger).toHaveFocus()
    })
    const connection = canvas.getByRole('button', { name: 'Connection details' })
    await userEvent.click(connection)
    const dialog = within(screen.getByRole('dialog', { name: 'Connection details' }))
    const close = dialog.getByRole('button', { name: 'Close' })
    await waitFor(() => expect(close).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(async () => {
      await expect(
        screen.queryByRole('dialog', { name: 'Connection details' }),
      ).not.toBeInTheDocument()
      await expect(connection).toHaveFocus()
    })
    const card = canvasElement.querySelector<HTMLElement>('[data-card="Questing Beast"]')!
    await userEvent.hover(card)
    const inspected = await screen.findByRole('complementary', {
      name: 'Questing Beast inspection',
    })
    const inspection = within(inspected)
    // Long-pressing or dragging over the table selects nothing (#290).
    const unselectable = [
      card,
      inspected,
      canvasElement.querySelector<HTMLElement>('[data-card="Lightning Bolt"]')!,
      canvas.getByRole('group', { name: 'Your counters and designations' }),
      canvas.getByRole('navigation', { name: 'Turn phases' }),
    ].filter((surface) => getComputedStyle(surface).userSelect !== 'none')
    await expect(unselectable).toEqual([])
    await expect(inspection.getByRole('complementary', { name: 'Card mechanics' })).toBeVisible()
    await userEvent.unhover(card)
    await userEvent.hover(canvasElement.querySelector<HTMLElement>('[data-card="Lightning Bolt"]')!)
    await expect(
      screen.queryByRole('complementary', { name: 'Card mechanics' }),
    ).not.toBeInTheDocument()
    await userEvent.unhover(
      canvasElement.querySelector<HTMLElement>('[data-card="Lightning Bolt"]')!,
    )
    // By touch a tap never inspects; holding a card does, and lifting closes it (#291).
    const finger = { pointerType: 'touch', pointerId: 7, clientX: 40, clientY: 40 }
    const beastInspection = () =>
      screen.queryByRole('complementary', { name: 'Questing Beast inspection' })
    const pressed = fn()
    card.addEventListener('click', pressed)
    await fireEvent.pointerDown(card, finger)
    await fireEvent.pointerUp(card, finger)
    await fireEvent.mouseOver(card)
    await fireEvent.click(card)
    await expect(beastInspection()).not.toBeInTheDocument()
    await expect(pressed).toHaveBeenCalledTimes(1)
    await fireEvent.pointerDown(card, finger)
    await waitFor(() => expect(beastInspection()).toBeVisible())
    await fireEvent.pointerUp(card, finger)
    await expect(beastInspection()).not.toBeInTheDocument()
    // The click a lift produces after an inspection never reaches the card.
    await fireEvent.click(card)
    await expect(pressed).toHaveBeenCalledTimes(1)
    card.removeEventListener('click', pressed)
    await fireEvent.pointerDown(card, finger)
    await fireEvent.pointerMove(card, { ...finger, clientX: 80 })
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS + 100))
    await expect(beastInspection()).not.toBeInTheDocument()
    await fireEvent.pointerUp(card, { ...finger, clientX: 80 })
    // The table moving under the spot last tapped replays a mouse-over long after the tap.
    await new Promise((resolve) => setTimeout(resolve, 800))
    await fireEvent.mouseOver(card)
    await expect(beastInspection()).not.toBeInTheDocument()
    // A mouse moving again, or a key, ends touch mode and hovering inspects again.
    await fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 60, clientY: 60 })
    await fireEvent.mouseOver(card)
    await waitFor(() => expect(beastInspection()).toBeVisible())
    await fireEvent.mouseOut(card)
    await waitFor(() => expect(beastInspection()).not.toBeInTheDocument())
    await fireEvent.pointerDown(card, finger)
    await fireEvent.pointerUp(card, finger)
    await fireEvent.keyDown(card, { key: 'Shift' })
    await fireEvent.mouseOver(card)
    await waitFor(() => expect(beastInspection()).toBeVisible())
    await fireEvent.mouseOut(card)
  },
  args: { board: midgameBoard() },
  parameters: {
    modes: {
      phonePortrait: { viewport: { width: 390, height: 844 } },
      phoneLandscape: { viewport: { width: 844, height: 390 } },
      phoneLandscapeWide: { viewport: { width: 915, height: 412 } },
      laptop: { viewport: { width: 1280, height: 720 } },
      tabletPortrait: { viewport: { width: 820, height: 1180 } },
    },
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Can seats, hand, priority, stack, and an ordinary battlefield be read at a glance? Open a public zone and confirm that closing it returns focus.',
      },
    },
  },
}

export const OpponentPlay: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // It fades in; wait out the entrance rather than read its first frame.
    await waitFor(() =>
      expect(canvas.getByRole('status', { name: 'Opponent cast Opt' })).toBeVisible(),
    )
    // Reduced motion drops the entrance.
    const spotlight = canvasElement.querySelector<HTMLElement>('[data-opponent-play]')!
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    await expect(getComputedStyle(spotlight).animationName === 'none').toBe(reduced)
  },
  parameters: {
    controls: { disable: true },
    modes: { 'reduced motion': { prefersReducedMotion: 'reduce' } },
    docs: {
      description: {
        story:
          "The opponent's newest spell or ability, large in the middle of the table while it waits on the player's answer, and for a moment when it resolves at once.",
      },
    },
  },
}

export const OpponentPlayGivesWay: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // It fades in; wait out the entrance rather than read its first frame.
    await waitFor(() =>
      expect(canvas.getByRole('status', { name: 'Opponent cast Opt' })).toBeVisible(),
    )
    const bolt = canvasElement.querySelector<HTMLElement>('[data-card="Lightning Bolt"]')!
    // A pointer that crosses a card just as the play appears only hides it while it rests there.
    await userEvent.hover(bolt)
    await userEvent.unhover(bolt)
    await waitFor(() =>
      expect(canvas.getByRole('status', { name: 'Opponent cast Opt' })).toBeVisible(),
    )
    // Once it has been in view, pointing at any card dismisses it for good; the stack rail still
    // lists the play.
    await new Promise((resolve) => setTimeout(resolve, OPPONENT_PLAY_SETTLE_MS))
    await userEvent.hover(bolt)
    await userEvent.unhover(bolt)
    await waitFor(() => expect(canvasElement.querySelector('[data-opponent-play]')).toBeNull())
    await expect(canvas.getByRole('complementary', { name: 'Stack' })).toHaveTextContent('Opt')
  },
  parameters: { controls: { disable: true } },
}

export const OpponentPlayInReplay: Story = {
  render: (args) => <BoardStory board={midgameBoard()} onLegalAction={args.onLegalAction} replay />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() =>
      expect(canvas.getByRole('complementary', { name: 'Stack' })).toHaveTextContent('Opt'),
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    await expect(canvasElement.querySelector('[data-opponent-play]')).toBeNull()
  },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story: "A replay lists the opponent's play in the stack rail only, never large mid-table.",
      },
    },
  },
}

export const OpponentPlayHolds: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() =>
      expect(canvas.getByRole('status', { name: 'Opponent cast Opt' })).toBeVisible(),
    )
    // While it waits on the player's answer it outlasts the hold that a play resolving at once gets.
    await new Promise((resolve) => setTimeout(resolve, OPPONENT_PLAY_HOLD_MS + 400))
    await waitFor(() =>
      expect(canvas.getByRole('status', { name: 'Opponent cast Opt' })).toBeVisible(),
    )
  },
  parameters: { controls: { disable: true } },
}

export const OpponentPlayWhileSpectating: Story = {
  render: (args) => (
    <BoardStory board={midgameBoard()} onLegalAction={args.onLegalAction} interactive={false} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() =>
      expect(canvas.getByRole('complementary', { name: 'Stack' })).toHaveTextContent('Opt'),
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    await expect(canvasElement.querySelector('[data-opponent-play]')).toBeNull()
  },
  parameters: { controls: { disable: true } },
}

export const RefusedDrop: Story = {
  args: { board: { ...midgameBoard(), actionNotice: STALE_ACTION_NOTICE } },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'A card dropped after the engine stopped offering its play: does the player learn why nothing happened?',
      },
    },
  },
}

export const MixedSupport: Story = {
  args: { board: mixedSupportBoard() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const kinds = (name: string) =>
      [...canvas.getByRole('group', { name }).querySelectorAll<HTMLElement>('[data-kind]')].map(
        (group) => group.dataset['kind'],
      )
    await expect(kinds('Your other permanents')).toEqual([
      'planeswalker',
      'enchantment',
      'artifact',
      'token',
    ])
    await expect(kinds('Opponent other permanents')).toEqual([
      'planeswalker',
      'enchantment',
      'token',
    ])
    const support = canvas.getByRole('group', { name: 'Your other permanents' })
    const tokens = support.querySelector<HTMLElement>('[data-kind="token"]')!
    await expect(
      [...tokens.querySelectorAll<HTMLElement>('[data-card]')].map(
        (card) => `${card.dataset['card']}×${card.dataset['pileCount']}`,
      ),
    ).toEqual(['Treasure×3', 'Clue×2', 'Food×1'])
    // Counts and tags stay whole inside the lane, and a tag never covers its pile's count.
    const lane = support.closest('section')!.getBoundingClientRect()
    const inside = (rect: DOMRect) =>
      rect.left >= lane.left - 1 &&
      rect.right <= lane.right + 1 &&
      rect.top >= lane.top - 1 &&
      rect.bottom <= lane.bottom + 1
    const marks = [...support.querySelectorAll<HTMLElement>('[data-card]')].map((card) => ({
      count: within(card).queryByText(/^×\d+$/),
      tag: within(card).queryByText('Tap for mana'),
    }))
    await expect(marks.filter((mark) => mark.count)).toHaveLength(2)
    await expect(marks.filter((mark) => mark.tag)).toHaveLength(2)
    for (const { count, tag } of marks) {
      for (const mark of [count, tag]) {
        if (mark) {
          await expect(inside(mark.getBoundingClientRect())).toBe(true)
        }
      }
      if (count && tag) {
        const a = count.getBoundingClientRect()
        const b = tag.getBoundingClientRect()
        const overlaps =
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
        await expect(overlaps).toBe(false)
      }
    }
    // The wider budget a short land row allows never crowds the lands or outgrows the lane
    // (a phone splits the lane into fixed halves instead).
    await expect(support.scrollWidth).toBeLessThanOrEqual(support.clientWidth)
    if (window.innerWidth > 600) {
      const lands = support.parentElement!.firstElementChild!.querySelectorAll('[data-card]')
      const landsRight = Math.max(...[...lands].map((land) => land.getBoundingClientRect().right))
      await expect(landsRight).toBeLessThan(support.getBoundingClientRect().left)
    }
  },
  parameters: {
    modes: {
      phonePortrait: { viewport: { width: 390, height: 844 } },
      phoneLandscape: { viewport: { width: 844, height: 390 } },
      laptop: { viewport: { width: 1280, height: 720 } },
      tabletPortrait: { viewport: { width: 820, height: 1180 } },
    },
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Noncreature, nonland permanents grouped by kind with a gap between kinds: planeswalkers and battles, enchantments, artifacts, then tokens.',
      },
    },
  },
}

export const Crowded: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const counters = canvas.getByRole('group', { name: 'Your counters and designations' })
    await expect(
      within(counters)
        .getAllByRole('button')
        .map((chip) => chip.getAttribute('aria-label')),
    ).toEqual(['Poison 8', 'Energy 1200', 'Experience 2400'])
    const note = canvas.getByText('2 tapped lands', { exact: true })
    const life = canvasElement.querySelector('[data-player="self"] [data-life]')!
    await expect(note.getBoundingClientRect().bottom).toBeLessThan(life.getBoundingClientRect().top)
    // Large totals stay whole: no chip clips its number or runs past the screen.
    for (const chip of counters.querySelectorAll('button')) {
      await expect(chip.scrollWidth).toBeLessThanOrEqual(chip.clientWidth)
      await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
    }
    const stack = canvas.getByRole('complementary', { name: 'Stack' })
    const entries = stack.querySelectorAll<HTMLElement>('[tabindex="0"]')
    await expect(entries.length).toBeGreaterThan(0)
    entries[entries.length - 1]!.focus()
    await expect(entries[entries.length - 1]).toHaveFocus()
    const stackBounds = entries[entries.length - 1]!.getBoundingClientRect()
    await expect(stackBounds.top).toBeLessThan(window.innerHeight)
    await expect(stackBounds.bottom).toBeGreaterThan(0)
    const hand = canvasElement.querySelectorAll<HTMLElement>(
      '[data-zone="hand"][data-owner="self"] [data-card]',
    )
    await expect(hand.length).toBeGreaterThan(0)
    hand[hand.length - 1]!.focus()
    await expect(hand[hand.length - 1]).toHaveFocus()
    // A hand larger than the screen shrinks to fit it: no card sits off screen, at desktop or phone width.
    for (const card of hand) {
      const bounds = card.getBoundingClientRect()
      await expect(bounds.left).toBeLessThan(window.innerWidth - 8)
      await expect(bounds.right).toBeGreaterThan(8)
    }
    canvas.getByRole('button', { name: 'Board options' }).focus()
  },
  render: (args) => (
    <BoardStory board={crowdedBoard(args.crowdedVariant)} onLegalAction={args.onLegalAction} />
  ),
  parameters: {
    modes: { phonePortrait: { viewport: { width: 390, height: 844 } } },
    controls: { include: ['crowdedVariant'] },
    docs: {
      description: {
        story:
          'Can every hand card and stack entry remain reachable, and do dense support lanes compact into two rows? Switch between the two bounded stress cases.',
      },
    },
  },
}

export const IdenticalTokens: Story = {
  args: { board: identicalTokensBoard() },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Do identical permanents share one pile with a count, in the creature lane as in the support lane?',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const soldiers = canvas
      .getByRole('region', { name: 'Your creatures' })
      .querySelectorAll<HTMLElement>('[data-card="Soldier"]')
    await expect([...soldiers].map((card) => card.dataset['pileCount'])).toEqual(['5'])
    const treasures = canvasElement.querySelectorAll<HTMLElement>(
      '[data-zone="battlefield"] [data-card="Treasure"][data-controller-seat="1"]',
    )
    await expect([...treasures].map((card) => card.dataset['pileCount'])).toEqual(['3'])
  },
}

function ClearingBoardStory({ onLegalAction }: Pick<BoardStoryArgs, 'onLegalAction'>) {
  const [board, setBoard] = useState<BoardSnapshot>(denseCreaturesBoard)
  return (
    <>
      <BoardStory board={board} onLegalAction={onLegalAction} />
      <FixtureControls>
        <button type="button" onClick={() => setBoard({ ...combatBoard(), prompt: null })}>
          Clear the board
        </button>
      </FixtureControls>
    </>
  )
}

export const ClearingBoard: Story = {
  render: (args) => <ClearingBoardStory onLegalAction={args.onLegalAction} />,
  play: async ({ canvasElement }) => {
    if (!window.matchMedia('(max-width: 600px)').matches) {
      return
    }
    // Upright, a crowded board shrinks its cards; when it empties, they grow back to the room.
    const cardWidth = () =>
      Number.parseFloat(
        canvasElement
          .querySelector<HTMLElement>('[data-fill]')
          ?.style.getPropertyValue('--canvas-card-w') ?? '',
      )
    await waitFor(() => expect(cardWidth()).toBe(56))
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Clear the board' }))
    await waitFor(() => expect(cardWidth()).toBeGreaterThan(56))
  },
  parameters: {
    modes: { phonePortrait: { viewport: { width: 390, height: 664 } } },
    controls: { disable: true },
    docs: {
      description: {
        story:
          'On an upright phone, do battlefield cards grow back when a crowded board empties? Clear the board to switch to a quiet one.',
      },
    },
  },
}

export const DenseCreatures: Story = {
  args: { board: denseCreaturesBoard() },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Can each of 64 creatures remain readable and individually inspectable, with keyboard access to both ends of each scrolling row?',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const name of ['Your creatures', 'Opponent creatures']) {
      const lane = canvas.getByRole('region', { name })
      const cards = [...lane.querySelectorAll<HTMLElement>('[data-instance-id]')]
      await expect(cards).toHaveLength(64)
      await expect(new Set(cards.map((card) => card.dataset['instanceId'])).size).toBe(64)
      await expect(lane.scrollWidth).toBeGreaterThan(lane.clientWidth)
      lane.focus()
      await expect(lane).toHaveFocus()
      for (const card of [cards[0]!, cards[cards.length - 1]!]) {
        card.focus()
        await waitFor(async () => {
          const bounds = card.getBoundingClientRect()
          const viewport = lane.getBoundingClientRect()
          await expect(bounds.width).toBeGreaterThanOrEqual(84)
          await expect(bounds.height).toBeGreaterThanOrEqual(44)
          await expect(bounds.left).toBeGreaterThanOrEqual(viewport.left)
          await expect(bounds.right).toBeLessThanOrEqual(viewport.right)
          await expect(bounds.top).toBeGreaterThanOrEqual(viewport.top + 6)
          await expect(bounds.bottom).toBeLessThanOrEqual(viewport.bottom - 6)
        })
        await expect(card).toHaveFocus()
        await expect(
          screen.getByRole('complementary', { name: 'Scute Swarm inspection' }),
        ).toBeVisible()
      }
      // Every card sits in the native tab order, so Tab moves through them in DOM order.
      // Real Tab presses cover entering the row and reaching its last card. The sweep
      // between uses focus(), which runs the same scroll-into-view handler. A Tab press
      // through user-event re-scans the whole page's tab order.
      await expect(cards.filter((card) => card.tabIndex !== 0)).toEqual([])
      lane.focus()
      await userEvent.tab()
      await expect(cards[0]).toHaveFocus()
      await userEvent.tab()
      await expect(cards[1]).toHaveFocus()
      // The focus handler scrolls synchronously, so bounds are final once focus() returns.
      // The sweep collects misses and asserts once. An instrumented assertion costs
      // several milliseconds, and one per card would push this story past the 15 s
      // test limit on a slow runner.
      const missed = cards.flatMap((card, index) => {
        card.focus()
        const bounds = card.getBoundingClientRect()
        const viewport = lane.getBoundingClientRect()
        const focused = document.activeElement === card
        if (focused && bounds.left >= viewport.left && bounds.right <= viewport.right) {
          return []
        }
        return [
          {
            name: card.dataset['card'],
            index,
            lane: name,
            focused,
            left: bounds.left,
            right: bounds.right,
            viewLeft: viewport.left,
            viewRight: viewport.right,
          },
        ]
      })
      await expect(missed).toEqual([])
      cards.at(-2)!.focus()
      await userEvent.tab()
      await expect(cards.at(-1)).toHaveFocus()
      cards[0]!.focus()
    }
    const lane = canvas.getByRole('region', { name: 'Your creatures' })
    lane.focus()
    const target = lane.querySelector<HTMLElement>('[data-instance-id]')!
    await waitFor(async () => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(target).transform)
      await expect(Math.hypot(matrix.a, matrix.b)).toBeCloseTo(1, 3)
    })
    const arrow = canvasElement.querySelector<SVGPathElement>('[data-arrow-kind="targetSpec"]')!
    const previous = arrow.getAttribute('d')
    lane.scrollLeft += 200
    await waitFor(async () => {
      await expect(arrow.getAttribute('d')).not.toBe(previous)
      const point = arrow
        .getPointAtLength(arrow.getTotalLength())
        .matrixTransform(arrow.getScreenCTM()!)
      const bounds = target.getBoundingClientRect()
      await expect(point.x).toBeGreaterThanOrEqual(bounds.left - 8)
      await expect(point.x).toBeLessThanOrEqual(bounds.right + 8)
      await expect(point.y).toBeGreaterThanOrEqual(bounds.top - 8)
      await expect(point.y).toBeLessThanOrEqual(bounds.bottom + 8)
    })
    lane.scrollLeft = 0
    canvas.getByRole('button', { name: 'Board options' }).focus()
  },
}

export const RefusedPaymentPile: Story = {
  args: { board: unpayableCostPileBoard(unpayableCostNotice('Lightning Helix')) },
  play: async ({ canvasElement }) => {
    const pile = canvasElement.querySelector<HTMLElement>('[data-card="Plains"]')!
    await expect(pile).toHaveAttribute('data-pile-count', '3')
    const count = within(pile).getByText('×3').getBoundingClientRect()
    const badge = within(pile).getByText('Tap for mana').getBoundingClientRect()
    const overlaps =
      count.left < badge.right &&
      badge.left < count.right &&
      count.top < badge.bottom &&
      badge.top < count.bottom
    await expect(overlaps).toBe(false)
  },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Three identical lands the player is told to tap share one pile: is the count still readable beside the "Tap for mana" tag?',
      },
    },
  },
}

export const RefusedPayment: Story = {
  args: { board: unpayableCostBoard(unpayableCostNotice('Lightning Helix')) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText('Tap the highlighted cards for mana, then choose Lightning Helix again.'),
    ).toHaveAttribute('role', 'status')
    const marked = canvas.getAllByText('Tap for mana')
    await expect(
      marked.map((badge) => badge.closest('[data-card]')?.getAttribute('data-card')),
    ).toEqual(['Mountain', 'Plains'])
  },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'After a refused automatic payment, can a new player see which cards to tap and that the spell must be chosen again?',
      },
    },
  },
}

/** Each previewed tile's name and tag, in board order. */
function payMarks(board: HTMLElement): [string | null, string | null][] {
  return [...board.querySelectorAll('[data-pay-preview]')].map((mark) => [
    mark.closest('[data-card]')!.getAttribute('data-card'),
    mark.textContent,
  ])
}

/** Tags on the same tile whose boxes cross, by text. */
function crossingTags(tile: HTMLElement, tags: string[]): string[] {
  const boxes = tags.map(
    (tag) => [tag, within(tile).getByText(tag).getBoundingClientRect()] as const,
  )
  return boxes.flatMap(([a, box], i) =>
    boxes
      .slice(i + 1)
      .filter(
        ([, other]) =>
          box.left < other.right &&
          other.left < box.right &&
          box.top < other.bottom &&
          other.top < box.bottom,
      )
      .map(([b]) => `${a} / ${b}`),
  )
}

export const PaymentPreview: Story = {
  args: { board: paymentPreviewBoard() },
  render: (args) => <BoardStory board={args.board} onLegalAction={args.onLegalAction} dragToPlay />,
  play: async ({ canvasElement }) => {
    const spell = canvasElement.querySelector<HTMLElement>(
      '[data-zone="hand"][data-owner="self"] [data-card="Beast Within"]',
    )!
    const paid = [
      ['Forest', '2 tap'],
      ['Mountain', 'Taps'],
    ]
    await expect(payMarks(canvasElement)).toEqual([])
    await userEvent.hover(spell)
    // The Forest pile says how many of its lands pay; the Mountain pays alone; the Islands stay out.
    await waitFor(() => expect(payMarks(canvasElement)).toEqual(paid))
    const forests = canvasElement.querySelector<HTMLElement>('[data-card="Forest"]')!
    await expect(forests).toHaveAttribute(
      'aria-description',
      '3 identical cards. 2 of 3 tap to pay',
    )
    await expect(crossingTags(forests, ['×3', '2 tap'])).toEqual([])
    // The lift is motion: with reduced motion the ring and tag mark the lands without it.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    await waitFor(() =>
      expect(getComputedStyle(forests).translate).toBe(reduced ? 'none' : '0px -3px'),
    )
    await userEvent.unhover(spell)
    await waitFor(() => expect(payMarks(canvasElement)).toEqual([]))
    // Without a mouse: pressing the card and dragging it toward the battlefield keeps the payment
    // marked (a still hold also opens the inspection); letting go clears it.
    const box = spell.getBoundingClientRect()
    const finger = {
      pointerType: 'touch',
      pointerId: 11,
      clientX: box.left + box.width / 2,
      clientY: box.top + 12,
    }
    await fireEvent.pointerDown(spell, finger)
    await fireEvent.pointerMove(spell, { ...finger, clientY: finger.clientY - 120 })
    await waitFor(() => expect(payMarks(canvasElement)).toEqual(paid))
    await fireEvent.pointerUp(spell, { ...finger, clientY: finger.clientY - 120 })
    await waitFor(() => expect(payMarks(canvasElement)).toEqual([]))
  },
  parameters: {
    controls: { disable: true },
    modes: {
      phonePortrait: { viewport: { width: 390, height: 844 } },
      tabletPortrait: { viewport: { width: 820, height: 1180 } },
      reducedMotion: { prefersReducedMotion: 'reduce' },
    },
    docs: {
      description: {
        story:
          'Pointing at a castable card in hand, or dragging it on a touch screen, marks the lands the engine would tap to pay for it: can the player tell which of a pile pay before committing?',
      },
    },
  },
}

export const PaymentPreviewBesideBadges: Story = {
  args: { board: paymentPreviewBoard(true) },
  play: async ({ canvasElement }) => {
    await userEvent.hover(
      canvasElement.querySelector<HTMLElement>(
        '[data-zone="hand"][data-owner="self"] [data-card="Beast Within"]',
      )!,
    )
    await waitFor(() =>
      expect(payMarks(canvasElement)).toEqual([
        ['Forest', '1 tap'],
        ['Mountain', 'Taps'],
        ['Mutavault', 'Taps'],
      ]),
    )
    const tile = (name: string) =>
      canvasElement.querySelector<HTMLElement>(`[data-card="${name}"]`)!
    const activate = tile('Mutavault').querySelector('[class*="activateBadge"]')!
    const tag = within(tile('Mutavault')).getByText('Taps').getBoundingClientRect()
    const badge = activate.getBoundingClientRect()
    await expect([
      ...crossingTags(tile('Forest'), ['×3', 'Tap for mana', '1 tap']),
      ...crossingTags(tile('Mountain'), ['Tap for mana', 'Taps']),
      ...(tag.left < badge.right &&
      badge.left < tag.right &&
      tag.top < badge.bottom &&
      badge.top < tag.bottom
        ? ['Activate / Taps']
        : []),
    ]).toEqual([])
  },
  parameters: {
    controls: { disable: true },
    modes: { phonePortrait: { viewport: { width: 390, height: 844 } } },
    docs: {
      description: {
        story:
          'A payment preview on tiles that also carry a pile count, the "Tap for mana" hint or the Activate badge: does every mark stay readable?',
      },
    },
  },
}

/** Midgame at the start of a turn: nothing waits on the stack. */
function turnStartBoard(): BoardSnapshot {
  return { ...midgameBoard(), stack: [], stackCount: 0, targetArrows: [] }
}

/** The opponent's turn 5 ends and the player's turn 6 begins while the board is open. */
function TurnStartStory({
  onLegalAction,
  replay = false,
}: {
  onLegalAction: BoardStoryArgs['onLegalAction']
  replay?: boolean
}) {
  const [board, setBoard] = useState<BoardSnapshot>(() => {
    const start = turnStartBoard()
    return { ...start, turnNumber: 5, activeSeatId: start.opponentSeatId, legalActions: [] }
  })
  useEffect(() => setBoard(turnStartBoard()), [])
  return <BoardStory board={board} onLegalAction={onLegalAction} replay={replay} />
}

export const TurnStart: Story = {
  render: (args) => <TurnStartStory onLegalAction={args.onLegalAction} />,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector('[data-yours="true"]')).toHaveTextContent(
        'Your turnTurn 6',
      ),
    )
    const banner = canvasElement.querySelector<HTMLElement>('[data-yours="true"]')!
    await expect(getComputedStyle(banner).pointerEvents).toBe('none')
    // Reduced motion drops the fade; the band still goes when its time is up.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    await expect(getComputedStyle(banner).animationName === 'none').toBe(reduced)
    await waitFor(() => expect(canvasElement.querySelector('[data-yours]')).toBeNull(), {
      timeout: TURN_BANNER_MS + 1000,
    })
  },
  parameters: {
    controls: { disable: true },
    modes: { 'reduced motion': { prefersReducedMotion: 'reduce' } },
    docs: {
      description: {
        story:
          'A new turn is announced across the middle of the table for a moment: whose turn it is, in large type, and its number.',
      },
    },
  },
}

export const TurnStartInReplay: Story = {
  render: (args) => <TurnStartStory onLegalAction={args.onLegalAction} replay />,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(within(canvasElement).getAllByText('Turn 6', { exact: false }).length).toBeGreaterThan(
        0,
      ),
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    await expect(canvasElement.querySelector('[data-yours]')).toBeNull()
  },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'A replay steps through turns without the new-turn band; the phase track names whose turn it is.',
      },
    },
  },
}
