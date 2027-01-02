import { OfflineFiles } from '@shared/pwa/use-offline-files'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import type { CardView } from '@engine/state/gre-view-types'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { STALE_ACTION_NOTICE } from '@engine/runtime/action-notice'
import { BoardStory, FixtureControls, MotionBoardStory } from './BoardStory'
import { unpayableCostNotice } from '@engine/runtime/action-notice'
import {
  crowdedBoard,
  identicalTokensBoard,
  tokenPicturesBoard,
  midgameBoard,
  mixedSupportBoard,
  paymentPreviewBoard,
  blockedCombatBoard,
  unavailablePricesBoard,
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
  tags: ['check-render'],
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

const phonePortrait = { viewport: { width: 390, height: 844 } }
const modes = {
  phonePortrait,
  phoneLandscape: { viewport: { width: 844, height: 390 } },
  phoneLandscapeWide: { viewport: { width: 915, height: 412 } },
  laptop: { viewport: { width: 1280, height: 720 } },
  tabletPortrait: { viewport: { width: 820, height: 1180 } },
}
const reducedMotion = { prefersReducedMotion: 'reduce' }
const desktop = () => window.matchMedia('(min-width:920px) and (min-height:590px)').matches

function visibleTargets(root: HTMLElement, selector: string) {
  const tiles = [...root.querySelectorAll<HTMLElement>(selector)]
  const unreachable = tiles.filter((t) => {
    const b = t.getBoundingClientRect()
    return (
      b.right <= 0 ||
      b.left >= innerWidth ||
      b.top >= innerHeight ||
      b.bottom <= 0 ||
      !b.width ||
      !b.height
    )
  })
  return unreachable.map((el) => el.dataset['card'] ?? el.id)
}
export const DesktopPiles: Story = {
  play: async ({ canvasElement: root }) => {
    const canvas = within(root)
    const graveyard = await canvas.findByRole('button', {
      name: /^Your graveyard, 2, top card: Giant Growth/,
    })
    graveyard.focus()
    const inspection = await canvas.findByRole('complementary', { name: 'Giant Growth inspection' })
    await expect(inspection).toBeVisible()
    const face = inspection.querySelector('[data-reading-size="readable"]')!
    const { width, height } = face.getBoundingClientRect()
    await expect(Math.abs(height - (width * 88) / 63)).toBeLessThan(1)
    await userEvent.keyboard('{Enter}')
    const keyboardGallery = await canvas.findByRole('dialog', { name: 'Your graveyard' })
    within(keyboardGallery).getByRole('button', { name: 'Return to table' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(keyboardGallery).not.toBeVisible())
    await expect(graveyard).toHaveFocus()
    await userEvent.tab()
    await waitFor(() =>
      expect(canvas.queryByRole('complementary', { name: 'Giant Growth inspection' })).toBeNull(),
    )
    await userEvent.hover(graveyard)
    await expect(
      await canvas.findByRole('complementary', { name: 'Giant Growth inspection' }),
    ).toBeVisible()
    await userEvent.click(graveyard)
    const gallery = await canvas.findByRole('dialog', { name: 'Your graveyard' })
    await userEvent.click(await within(gallery).findByRole('button', { name: 'Giant Growth' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Back to pile' }))
    await userEvent.click(within(gallery).getByRole('button', { name: /^Library/ }))
    await expect(await within(gallery).findByText('Top card hidden')).toBeVisible()
    await expect(within(gallery).queryByRole('button', { name: 'Giant Growth' })).toBeNull()
    await userEvent.click(within(gallery).getByRole('button', { name: 'Return to table' }))
    await waitFor(() => expect(gallery).not.toBeVisible())
    await expect(graveyard).toHaveFocus()
  },
}

export const Midgame: Story = {
  parameters: { modes },
  play: async ({ canvasElement: root }) => {
    const canvas = within(root)
    await expect(
      await canvas.findByRole('group', { name: 'Your counters and designations' }),
    ).toBeVisible()
    await expect(
      canvas.getByRole('group', { name: "Opponent's counters and designations" }),
    ).toBeVisible()
    if (root.querySelector('[data-renderer="three"]')) {
      await waitFor(async () => {
        const buttons = [...root.querySelectorAll<HTMLElement>('#hand [data-piece="hand"]')]
        const faces = [...root.querySelectorAll<HTMLElement>('.printed-hand-face')]
        await expect(buttons.length).toBeGreaterThan(0)
        await expect(faces).toHaveLength(buttons.length)
        await expect(
          buttons.every((button, i) => {
            const face = faces[i]!
            const card = face.getBoundingClientRect()
            const hit = button.getBoundingClientRect()
            return (
              face.dataset['handFace'] === button.dataset['card'] &&
              !!face.textContent?.trim() &&
              card.width > 0 &&
              card.height > 0 &&
              card.left < hit.right &&
              card.right > hit.left &&
              card.top < hit.bottom &&
              card.bottom > hit.top
            )
          }),
        ).toBe(true)
      })
    }
    await expect(canvas.getByRole('button', { name: 'Game menu' })).toBeVisible()
    await expect(root.querySelector('#stack')).toHaveTextContent('Opt')
    await expect(visibleTargets(root, '[data-piece],#confirm,#player,#opponent')).toEqual([])
    const beast = root.querySelector<HTMLButtonElement>('[data-piece][data-card="Questing Beast"]')!
    beast.focus()
    if (desktop()) {
      const inspection = await canvas.findByRole('complementary', {
        name: 'Questing Beast inspection',
      })
      await expect(inspection).toBeVisible()
      const face = inspection.querySelector<HTMLElement>('[data-reading-size="readable"]')!
      const { width, height } = face.getBoundingClientRect()
      await expect(Math.abs(height - (width * 88) / 63)).toBeLessThan(1)
      const rules = face.querySelector<HTMLElement>('[data-card-rules]')!
      await waitFor(() => expect(getComputedStyle(rules).fontSize).toBe('12px'))
      await expect(rules.scrollHeight).toBeGreaterThan(rules.clientHeight)
      beast.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 40 }))
      await expect(rules.scrollTop).toBeGreaterThan(0)
      await userEvent.keyboard('{Tab}')
      await expect(inspection).toHaveFocus()
      await userEvent.keyboard('{End}')
      await expect(rules.scrollTop).toBeGreaterThanOrEqual(
        rules.scrollHeight - rules.clientHeight - 1,
      )
      await userEvent.keyboard('{Escape}')
      await expect(beast).toHaveFocus()
    }
    await userEvent.keyboard('{Enter}')
    const dialog = await canvas.findByRole('dialog')
    await expect(await within(dialog).findByText(/Any amount of damage/)).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Return to table' }))
    await expect(canvas.queryByRole('dialog')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: /^Your zones,/ }))
    const graveyard = canvas.queryByRole('button', { name: /^Graveyard 2$/ })
    if (graveyard) {
      await userEvent.click(graveyard)
    }
    await expect(
      within(
        root.querySelector<HTMLElement>('[data-owner="self"][data-zone="graveyard"]')!,
      ).getByRole('button', { name: /Giant Growth/ }),
    ).toBeVisible()
  },
}

async function opponentCast(root: HTMLElement) {
  const spell = await within(root).findByRole('button', { name: /Opt.*Resolves next.*Opponent/ })
  await waitFor(() => expect(spell).toBeVisible())
  return spell
}
function menuStory(item?: string, section?: string, ready = false): Story {
  return {
    parameters: {
      modes: { phonePortrait, phoneLandscape: modes.phoneLandscape, laptop: modes.laptop },
    },
    decorators: [
      (Story) => {
        let saved = false
        return (
          <OfflineFiles.Provider
            value={{
              status: async () => (saved ? 'ready' : 'unprepared'),
              save: async () => {
                saved = true
              },
            }}
          >
            <Story />
          </OfflineFiles.Provider>
        )
      },
    ],
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      const screen = within(canvasElement.ownerDocument.body)
      await userEvent.click(await canvas.findByRole('button', { name: 'Game menu' }))
      if (item) {
        await userEvent.click(await canvas.findByRole('button', { name: item }))
      }
      if (section) {
        await userEvent.click(await screen.findByRole('button', { name: section }))
      }
      if (ready) {
        await userEvent.click(await screen.findByRole('button', { name: 'Download' }))
        await expect(await screen.findByText('Ready on this device.')).toBeVisible()
      }
    },
  }
}
export const GameMenu: Story = menuStory()
export const TurnStops: Story = menuStory('Turn stops')
export const OpponentStops: Story = menuStory('Turn stops', 'Opponents’ turns')
export const SoundAndBoard: Story = menuStory('Settings', 'Sound & board')
export const GameplaySettings: Story = menuStory('Settings', 'Gameplay')
export const ThisDevice: Story = menuStory('Settings', 'This device')
export const OfflineReady: Story = menuStory('Settings', 'This device', true)
export const OpponentPlay: Story = {
  parameters: { modes: { reducedMotion } },
  play: async ({ canvasElement }) => {
    await opponentCast(canvasElement)
  },
}
export const OpponentPlayGivesWay: Story = {
  play: async ({ canvasElement: root }) => {
    await opponentCast(root)
    await userEvent.hover(root.querySelector('[data-piece][data-card="Lightning Bolt"]')!)
    await waitFor(() =>
      expect(root.querySelector('[data-hand-face="Lightning Bolt"][data-lifted]')).toBeVisible(),
    )
    await expect(root.querySelector('#preview')).toHaveAttribute('aria-hidden', 'true')
    await expect(root.querySelector('#stack')).toHaveTextContent('Opt')
  },
}
export const OpponentPlayHolds: Story = {
  render: ({ board, onLegalAction }) => (
    <MotionBoardStory
      boards={[{ ...board, stack: [], stackCount: 0 }, board]}
      onLegalAction={onLegalAction}
    />
  ),
  play: async ({ canvasElement: root }) => {
    await stepAnnouncement(root, 'Opponent casts Opt')
    const spell = await opponentCast(root)
    await expect(spell).toBeVisible()
    await expect(root.querySelector('#confirm')).toBeEnabled()
  },
}
export const OpponentPlayInReplay: Story = {
  render: (args) => <BoardStory board={midgameBoard()} onLegalAction={args.onLegalAction} replay />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() =>
      expect(canvas.getByRole('complementary', { name: 'Stack' })).toHaveTextContent('Opt'),
    )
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

export const OpponentPlayWhileSpectating: Story = {
  render: (args) => (
    <BoardStory board={midgameBoard()} onLegalAction={args.onLegalAction} interactive={false} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() =>
      expect(canvas.getByRole('complementary', { name: 'Stack' })).toHaveTextContent('Opt'),
    )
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
  parameters: { modes },
  play: async ({ canvasElement: root }) => {
    const group = await within(root).findByRole('group', { name: 'Your other permanents' })
    const names = [...group.querySelectorAll('[data-card]')].map((el) =>
      el.getAttribute('data-card'),
    )
    await expect(names).toContain('Mind Stone')
    await expect(names.indexOf('Liliana of the Veil')).toBeLessThan(names.indexOf('Ghostly Prison'))
    await expect(group.querySelector('[data-card="Treasure"]')).toHaveAttribute(
      'data-pile-count',
      '3',
    )
    await expect(group.querySelector('[data-card="Clue"]')).toHaveAttribute('data-pile-count', '2')
    // In portrait these permanents share the row with lands. Each must
    // come into view and be hittable when the player moves focus to it.
    const cards = group.querySelectorAll<HTMLElement>('[data-piece="support"]')
    await expect(cards).toHaveLength(7)
    for (const card of [...cards, cards[0]!]) {
      card.focus()
      await waitFor(() => {
        const b = card.getBoundingClientRect()
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
        return expect(card.contains(hit)).toBe(true)
      })
    }
  },
}
export const Crowded: Story = {
  play: async ({ canvasElement: root }) => {
    const counters = await within(root).findByRole('group', {
      name: 'Your counters and designations',
    })
    await expect(
      within(counters)
        .getAllByRole('button')
        .map((chip) => chip.getAttribute('aria-label')),
    ).toEqual(['Poison 8', 'Energy 1200', 'Experience 2400'])
    await expect(visibleTargets(root, '[data-piece="hand"]')).toEqual([])
    const end = [...root.querySelectorAll<HTMLElement>('[data-piece="hand"]')].at(-1)!
    end.focus()
    await expect(end).toHaveFocus()
    await expect(root.querySelectorAll('#stack button')).toHaveLength(6)
  },
  render: (args) => (
    <BoardStory board={crowdedBoard(args.crowdedVariant)} onLegalAction={args.onLegalAction} />
  ),
  parameters: { modes: { phonePortrait }, controls: { include: ['crowdedVariant'] } },
}

/** A token nobody printed shows a larger name, clear of the marks on its frame. */
export const TokenPictures: Story = {
  args: { board: tokenPicturesBoard() },
}

export const IdenticalTokens: Story = {
  args: { board: identicalTokensBoard() },
  play: async ({ canvasElement: root }) => {
    for (const [name, count] of [
      ['Soldier', '5'],
      ['Treasure', '3'],
    ] as const) {
      const tiles = root.querySelectorAll('[data-piece][data-card="' + name + '"]')
      await waitFor(() => expect(tiles).toHaveLength(1))
      await expect(tiles[0]).toHaveAttribute('data-pile-count', count)
    }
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

  play: async ({ canvasElement: root }) => {
    const width = () => root.querySelector('#blockers [data-piece]')!.getBoundingClientRect().width
    await waitFor(() => expect(width()).toBeGreaterThan(0))
    const small = width()
    await userEvent.click(within(root).getByRole('button', { name: 'Clear the board' }))
    await waitFor(() => expect(width()).toBeGreaterThan(small))
  },
  parameters: { modes: { phonePortrait: { viewport: { width: 390, height: 664 } } } },
}
export const DenseCreatures: Story = {
  args: { board: denseCreaturesBoard() },
  play: async ({ canvasElement: root }) => {
    for (const name of ['Your creatures', 'Opponent creatures']) {
      const lane = await within(root).findByRole('region', { name })
      const cards = lane.querySelectorAll<HTMLElement>('[data-piece]')
      await expect(cards).toHaveLength(64)
      for (const index of [0, 63]) {
        cards[index]!.focus()
        await expect(cards[index]).toHaveFocus()
        await waitFor(() =>
          expect(root.querySelector('#lens')).toHaveTextContent(index + 1 + '/' + (index + 1)),
        )
      }
    }
  },
}
export const RefusedPaymentPile: Story = {
  args: { board: unpayableCostPileBoard(unpayableCostNotice('Lightning Helix')) },
  play: async ({ canvasElement: root }) => {
    const pile = root.querySelector('#lands [data-card="Plains"]')
    await expect(pile).toHaveAttribute('data-pile-count', '3')
    await expect(pile).toHaveAccessibleDescription(/Tap for mana/)
    await userEvent.click(within(root).getByRole('button', { name: 'Expand your lands' }))
    await expect(root.querySelectorAll('#lands .possible')).toHaveLength(3)
  },
}
export const RefusedPayment: Story = {
  args: { board: unpayableCostBoard(unpayableCostNotice('Lightning Helix')) },
  play: async ({ canvasElement: root }) => {
    await expect(
      await within(root).findByText(
        'Tap the highlighted cards for mana, then choose Lightning Helix again.',
      ),
    ).toHaveAttribute('role', 'status')
    await expect(
      [...root.querySelectorAll('#lands .possible')].map((t) => t.getAttribute('data-card')),
    ).toEqual(['Mountain', 'Plains'])
  },
}
async function payment(root: HTMLElement, expected: Record<string, string>) {
  const button = root.querySelector<HTMLButtonElement>('#hand [data-card="Beast Within"]')!
  const marked = () =>
    Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>('[data-pay-count]')].map((el) => [
        el.dataset['card'],
        el.dataset['payCount'],
      ]),
    )
  if (desktop()) {
    await userEvent.hover(button)
    await waitFor(() => expect(marked()).toEqual(expected))
    await userEvent.unhover(button)
    await waitFor(() => expect(marked()).toEqual({}))
  } else {
    await expect(button).toBeVisible()
    await expect(button).toHaveAccessibleName(/Beast Within/)
  }
}
export const PaymentPreview: Story = {
  args: { board: paymentPreviewBoard() },
  parameters: { modes: { phonePortrait, tabletPortrait: modes.tabletPortrait, reducedMotion } },
  play: async ({ canvasElement }) => payment(canvasElement, { Forest: '2', Mountain: '1' }),
}
export const PaymentPreviewBesideBadges: Story = {
  args: { board: paymentPreviewBoard(true) },
  parameters: { modes: { phonePortrait } },
  play: async ({ canvasElement }) =>
    payment(canvasElement, { Forest: '1', Mountain: '1', Mutavault: '1' }),
}
function CombatThatEnds({ board, onLegalAction }: Pick<BoardStoryArgs, 'board' | 'onLegalAction'>) {
  const [over, setOver] = useState(false)
  const rest = (card: CardView): CardView => ({
    ...card,
    attacking: false,
    blocked: false,
    blocking: [],
    attackTargetId: undefined,
  })
  const after = {
    ...board,
    battlefield: board.battlefield.map(rest),
    opponentBattlefield: board.opponentBattlefield.map(rest),
  }
  return (
    <>
      <BoardStory board={over ? after : board} onLegalAction={onLegalAction} />
      <FixtureControls>
        <button type="button" onClick={() => setOver(true)}>
          End combat
        </button>
      </FixtureControls>
    </>
  )
}

export const BlockedCombatPair: Story = {
  args: { board: blockedCombatBoard() },
  render: CombatThatEnds,
  play: async ({ canvasElement: root }) => {
    const piece = (name: string) =>
      waitFor(() => {
        const el = root.querySelector<HTMLElement>(`#field [data-piece][data-card="${name}"]`)
        if (!el) {
          throw new Error(name + ' is not on the board')
        }
        return el
      })
    const [giant, bears, courser, bear] = await Promise.all(
      ['Hill Giant', 'Grizzly Bears', 'Centaur Courser', 'Runeclaw Bear'].map(piece),
    )
    const lit = () => [giant, bears, courser, bear].map((card) => card!.hasAttribute('data-linked'))
    await expect(lit()).toEqual([false, false, false, false])
    giant!.focus({ focusVisible: true } as FocusOptions)
    await waitFor(() => expect(lit()).toEqual([true, true, false, false]))
    bear!.focus({ focusVisible: true } as FocusOptions)
    await waitFor(() => expect(lit()).toEqual([false, false, true, true]))
    bear!.blur()
    await waitFor(() => expect(lit()).toEqual([false, false, false, false]))
    // The last link can disappear while its card keeps the focus.
    giant!.focus({ focusVisible: true } as FocusOptions)
    await waitFor(() => expect(lit()).toEqual([true, true, false, false]))
    within(root).getByRole('button', { name: 'End combat' }).click()
    await waitFor(() => expect(giant).not.toHaveClass('attacking'))
    await expect(giant).toHaveFocus()
    await waitFor(() => expect(lit()).toEqual([false, false, false, false]))
  },
}
export const UnavailablePrices: Story = {
  args: { board: unavailablePricesBoard() },
  play: async ({ canvasElement: root }) => {
    const canvas = within(root)
    await expect(
      await canvas.findByRole('button', { name: 'Opt, costs {1}{U}' }),
    ).toBeInTheDocument()
    await expect(
      canvas.getByRole('button', { name: /^Questing Beast/ }),
    ).toHaveAccessibleDescription(/Commander tax \+2/)
    if (root.querySelector('[data-renderer="three"]')) {
      await waitFor(() =>
        expect(
          [...root.querySelectorAll('.printed-hand-face')].map(
            (face) => face.querySelector('.hand-tax')?.textContent,
          ),
        ).toEqual([undefined, '+2']),
      )
    }
  },
}
/** Midgame at the start of a turn: nothing waits on the stack. */
function turnStartBoard(): BoardSnapshot {
  return { ...midgameBoard(), stack: [], stackCount: 0, targetArrows: [] }
}

/** Cross the turn boundary in either direction with the board open. */
function TurnStartStory({
  opponent = false,
  onLegalAction,
  replay = false,
}: {
  opponent?: boolean
  onLegalAction: BoardStoryArgs['onLegalAction']
  replay?: boolean
}) {
  const [start] = useState(turnStartBoard)
  const [advanced, setAdvanced] = useState(false)
  const farSideTakesTurn = opponent ? advanced : !advanced
  const farTurn = {
    ...start,
    turnNumber: advanced ? 7 : 5,
    activeSeatId: start.opponentSeatId,
    legalActions: [],
    canPass: false,
  }
  return (
    <>
      <BoardStory
        board={farSideTakesTurn ? farTurn : start}
        onLegalAction={onLegalAction}
        replay={replay}
      />
      <FixtureControls>
        <button type="button" onClick={() => setAdvanced(true)} disabled={advanced}>
          Step
        </button>
      </FixtureControls>
    </>
  )
}

export const TurnStart: Story = {
  render: (args) => <TurnStartStory onLegalAction={args.onLegalAction} />,
  play: async ({ canvasElement }) => {
    await stepAnnouncement(canvasElement, 'Your turn · 6')
    await expectTurn(canvasElement, 6, 'Your turn')
  },
  parameters: { modes: { reducedMotion } },
}
export const OpponentTurnStart: Story = {
  render: (args) => <TurnStartStory onLegalAction={args.onLegalAction} opponent />,
  play: async ({ canvasElement }) => {
    await stepAnnouncement(canvasElement, 'Opponent’s turn · 7')
    await expectTurn(canvasElement, 7, 'Opponent’s turn')
  },
}
export const TurnStartInReplay: Story = {
  render: (args) => <TurnStartStory onLegalAction={args.onLegalAction} replay />,
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Step' }))
    await expectTurn(canvasElement, 6, 'Your turn')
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

async function stepAnnouncement(root: HTMLElement, label: string) {
  const banner = root.querySelector<HTMLElement>('#announcement[role="status"]')!
  const announced = new Set<string>()
  const observer = new MutationObserver(() => {
    if (!banner.hidden) {
      announced.add(banner.textContent ?? '')
    }
  })
  observer.observe(banner, { attributes: true, attributeFilter: ['hidden'], childList: true })
  try {
    await userEvent.click(within(root).getByRole('button', { name: 'Step' }))
    await waitFor(() => expect(announced.has(label)).toBe(true))
  } finally {
    observer.disconnect()
  }
  await waitFor(() => expect(banner).not.toBeVisible(), { timeout: 2000 })
}

async function expectTurn(root: HTMLElement, turn: number, side: string) {
  const canvas = within(root)
  const status = canvas.getByRole('status', { name: 'Match status' })
  await waitFor(() => expect(status).toHaveTextContent(`Turn ${turn}`))
  await expect(status).toHaveTextContent(side)
  const phases = canvas.getByRole('navigation', { name: 'Turn phases' })
  await expect(phases.querySelector('[aria-current="step"]')).toBeVisible()
}
