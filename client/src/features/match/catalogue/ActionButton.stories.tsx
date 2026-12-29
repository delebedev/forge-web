import type { Meta, StoryObj } from '@storybook/react-vite'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { PromptView } from '@engine/state/gre-prompt-types'
import { expect, fn, userEvent, waitFor } from 'storybook/test'
import { BoardStory } from './BoardStory'
import { createFixture, type BoardOptions } from './fixture-builder'
import { combatBoard } from './fixtures'
import { blockersBoard } from './prompt-kinds-fixture'
import { WIDE_TABLE_QUERY } from '../tabletop/wide-table'
import { tableBoard } from './table-fixtures'

type Args = {
  board: BoardSnapshot
  /** The button's word, and under it the direction the engine names. */
  word: string
  caption?: string
  /** Clay goes on, red sends creatures into a fight, off-white lets a chance go. */
  tone: 'go' | 'fight' | 'let' | 'plain'
  /** The second choice beside the button. */
  other?: string
  passing?: boolean
}

/** A moment to act in, with a card the player could play. */
function moment(options: BoardOptions): BoardSnapshot {
  const { board, card, land, action } = createFixture(7000)
  const bolt = card('Lightning Bolt', { mana: '{R}', type: 'Instant' })
  return board({
    hand: [bolt],
    battlefield: [
      land('Mountain'),
      card('Grizzly Bears', { pt: '2/2', mana: '{1}{G}', type: 'Creature — Bear' }),
    ],
    opponentBattlefield: [
      card('Hill Giant', {
        pt: '3/3',
        mana: '{3}{R}',
        type: 'Creature — Giant',
        owner: 'opponent',
      }),
    ],
    legalActions: [action('Cast Lightning Bolt', { card: bolt })],
    priority: 'self',
    ...options,
  })
}

const opponentCombat = (step: string) => moment({ activeSeat: 'opponent', phase: 'Combat', step })

function declaringAttack(selected: boolean): BoardSnapshot {
  const board = combatBoard()
  const view = board.prompt as Extract<PromptView, { kind: 'attackers' }>
  return {
    ...board,
    phaseName: 'Combat',
    stepName: 'DeclareAttack',
    nextStepName: 'DeclareBlock',
    prompt: {
      ...board.prompt!,
      attackers: view.attackers.map((attacker) => ({ ...attacker, selected })),
    } as BoardSnapshot['prompt'],
  }
}

function declaringBlock(selected: boolean): BoardSnapshot {
  const board = blockersBoard()
  const view = board.prompt as Extract<PromptView, { kind: 'blockers' }>
  return {
    ...board,
    activeSeatId: board.opponentSeatId,
    phaseName: 'Combat',
    stepName: 'DeclareBlock',
    nextStepName: 'CombatDamage',
    prompt: {
      ...board.prompt!,
      blockers: view.blockers.map((blocker) => ({
        ...blocker,
        attackers: blocker.attackers.map((attacker, i) => ({
          ...attacker,
          selected: selected && i === 0,
        })),
      })),
    } as BoardSnapshot['prompt'],
  }
}

const controls = {
  choose: fn(async () => true),
  all: fn(async () => true),
  clear: fn(async () => true),
  submit: fn(async () => true),
}

const meta = {
  title: 'Gameplay/Action button',
  id: 'action-button',
  parameters: {
    layout: 'fullscreen',
    controls: { disable: true },
    docs: {
      description: {
        component:
          'Does the button say what pressing it does, where that leads, and whether creatures fight? One story per moment of a turn.',
      },
    },
  },
  render: ({ board, passing }) => (
    <BoardStory
      board={board}
      onLegalAction={() => {}}
      onStopPassing={passing ? () => {} : undefined}
      promptBinding={
        board.prompt && ({ kind: board.prompt.kind, view: board.prompt, controls } as PromptBinding)
      }
    />
  ),
  play: async ({ args, canvasElement }) => {
    if (args.tone === 'plain') {
      await waitFor(() =>
        expect(canvasElement.querySelector('#headline')).toHaveTextContent(args.word),
      )
      await expect(canvasElement.querySelector('#confirm')).not.toBeVisible()
      const track = canvasElement.querySelector<HTMLElement>('nav[aria-label="Turn phases"]')!
      if (window.matchMedia(WIDE_TABLE_QUERY).matches) {
        await expect(track).toBeVisible()
        const status = canvasElement.querySelector<HTMLElement>('[aria-label="Match status"]')!
        await expect(status).toBeVisible()
        await expect(status).toHaveTextContent(args.word)
        await expect(getComputedStyle(status).clipPath).toBe('none')
        const a = status.getBoundingClientRect()
        const b = track.getBoundingClientRect()
        await expect(a.bottom <= b.top || a.right <= b.left).toBe(true)
      }
      return
    }
    const button = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLButtonElement>('#confirm')
      void expect(found).toBeVisible()
      return found!
    })
    const beside = canvasElement.querySelector<HTMLElement>('#decline')!
    await expect({
      caption: button.querySelector('small')?.textContent,
      tone: button.dataset['tone'],
      other: beside.hidden ? undefined : beside.textContent,
    }).toEqual({ caption: args.caption, tone: args.tone, other: args.other })
    // Read aloud, the caption describes the button and stays out of its name.
    await expect(button).toHaveAccessibleName(args.word)
    await expect(button).toHaveAccessibleDescription(args.caption ?? '')
    await expect(button).toBeEnabled()
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

export const MainPhase: Story = {
  args: { board: moment({}), word: 'Next', caption: 'To combat', tone: 'go' },
}

export const NoAttackersChosen: Story = {
  args: { board: declaringAttack(false), word: 'No attacks', tone: 'let', other: 'All attack' },
}

export const AttackersChosen: Story = {
  args: {
    board: declaringAttack(true),
    word: 'Attack with 1',
    caption: 'To blockers',
    tone: 'fight',
    other: 'Cancel attacks',
  },
}

export const AfterAttacks: Story = {
  args: {
    board: moment({ phase: 'Combat', step: 'DeclareAttack' }),
    word: 'Next',
    caption: 'To blockers',
    tone: 'go',
  },
}

export const BeforeDamage: Story = {
  args: {
    board: moment({ phase: 'Combat', step: 'DeclareBlock' }),
    word: 'Next',
    caption: 'To damage',
    tone: 'fight',
  },
  parameters: { modes: { phonePortrait: { viewport: { width: 390, height: 664 } } } },
}

export const SecondMainPhase: Story = {
  args: { board: moment({ phase: 'Main2' }), word: 'End turn', tone: 'go' },
}

export const OpponentAttacks: Story = {
  args: {
    board: opponentCombat('DeclareAttack'),
    word: 'Pass',
    caption: 'To blockers',
    tone: 'let',
  },
}

export const NoBlockersChosen: Story = {
  args: { board: declaringBlock(false), word: 'No blocks', caption: 'To damage', tone: 'let' },
}

export const BlockersChosen: Story = {
  args: {
    board: declaringBlock(true),
    word: 'Block with 1',
    caption: 'To damage',
    tone: 'fight',
    other: 'Cancel blocks',
  },
  play: async (context) => {
    await meta.play(context)
    controls.clear.mockClear()
    controls.submit.mockClear()
    await userEvent.click(context.canvas.getByRole('button', { name: 'Cancel blocks' }))
    await expect(controls.clear).toHaveBeenCalledTimes(1)
    await expect(controls.submit).not.toHaveBeenCalled()
  },
}

export const OpponentSpell: Story = {
  args: {
    board: moment({
      activeSeat: 'opponent',
      stack: [
        createFixture(7500).card('Shock', { mana: '{R}', type: 'Instant', owner: 'opponent' }),
      ],
    }),
    word: 'Resolve',
    tone: 'go',
  },
}

export const Waiting: Story = {
  args: {
    board: {
      ...moment({ activeSeat: 'opponent', priority: 'opponent', legalActions: [] }),
      canPass: false,
    },
    word: 'Opponent’s turn',
    tone: 'plain',
  },
}

const partners = tableBoard()

/** A long commander name leaves Stop passing available. */
export const WaitingForPartners: Story = {
  args: {
    board: {
      ...partners,
      seatBoards: partners.seatBoards!.map((seat) =>
        seat.player.seatId === partners.activeSeatId
          ? { ...seat, commanderNames: ['Thrasios, Triton Hero', 'Tymna the Weaver'] }
          : seat,
      ),
    },
    word: 'Thrasios, Triton Hero & Tymna the Weaver’s turn',
    tone: 'plain',
    passing: true,
  },
  parameters: { modes: { phonePortrait: { viewport: { width: 390, height: 664 } } } },
  play: async (context) => {
    await meta.play(context)
    const stop = context.canvasElement.querySelector('#end-turn')!
    await expect(stop).toBeVisible()
    const box = stop.getBoundingClientRect()
    await expect(box.left).toBeGreaterThanOrEqual(0)
    await expect(box.right).toBeLessThanOrEqual(window.innerWidth)
  },
}
