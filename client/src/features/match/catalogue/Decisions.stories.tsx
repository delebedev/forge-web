import type { Meta, StoryObj } from '@storybook/react-vite'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import { BoardStory, FixtureControls } from './BoardStory'
import {
  castingBoard,
  combatBoard,
  crowdedBoard,
  numericInputBoard,
  openingHandBoard,
  replacementBoard,
  selectionBoard,
  targetingBoard,
  type CastingVariant,
  type NumericInputVariant,
  type SelectionVariant,
} from './fixtures'
import { scryBoard } from './scry-fixture'
import { mulliganBottomBoard } from './mulligan-fixture'
import { playerTargetBoard } from './player-target-fixture'
import {
  blockersBoard,
  cardNameBoard,
  damageAssignmentBoard,
  distributionBoard,
  orderBoard,
  paymentBoard,
} from './prompt-kinds-fixture'

/** An upright phone with the browser's own bars showing. */
const phonePortrait = { viewport: { width: 390, height: 664 } }

type DecisionStoryArgs = {
  case: keyof typeof caseBoards
  castingVariant: CastingVariant
  numericInputVariant: NumericInputVariant
  selectionVariant: SelectionVariant
  onLegalAction: ReturnType<typeof fn>
}

const openingHandControls = {
  keep: fn(async () => true).mockName('keepOpeningHand'),
  mulligan: fn(async () => true).mockName('takeMulligan'),
}

const attackerControls = {
  choose: fn(async () => true).mockName('toggleAttacker'),
  all: fn(async () => true).mockName('attackAll'),
  submit: fn(async () => true).mockName('submitAttackers'),
}

const numericControls = { adjust: fn(() => true), submit: fn(async () => true) }

const castingControls = {
  chooseCastingOption: fn(async () => true).mockName('chooseCastingOption'),
  chooseCastingOptionSelect: fn(async () => true).mockName('chooseCastingOptionSelect'),
  selectManaType: fn(() => true).mockName('selectManaType'),
  submitManaTypes: fn(async () => true).mockName('submitManaTypes'),
  chooseModalOption: fn(async () => true).mockName('chooseModalOption'),
  toggleModalOption: fn(() => true).mockName('toggleModalOption'),
  adjustModalOption: fn(() => true).mockName('adjustModalOption'),
  submitModalOptions: fn(async () => true).mockName('submitModalOptions'),
  cancel: fn(async () => true).mockName('cancel'),
}

const selectionControls = {
  toggle: fn(() => true).mockName('toggleSelectN'),
  submit: fn(async () => true).mockName('submitSelectN'),
  cancel: fn(async () => true).mockName('cancel'),
}

const groupControls = {
  move: fn(() => true).mockName('moveToGroup'),
  submit: fn(async () => true).mockName('submitGroups'),
}

const targetControls = {
  choose: fn(async () => true).mockName('chooseTarget'),
  submit: fn(async () => true).mockName('submitTargets'),
  cancel: fn(async () => true).mockName('cancelTarget'),
}

const blockerControls = {
  choose: fn(async () => true).mockName('chooseBlock'),
  submit: fn(async () => true).mockName('submitBlockers'),
}

const damageControls = {
  adjust: fn(() => true).mockName('adjustDamage'),
  submit: fn(async () => true).mockName('submitDamage'),
  ignoreBlockers: fn(async () => true).mockName('ignoreBlockers'),
  keepBlockers: fn(async () => true).mockName('keepBlockers'),
}

const paymentControls = {
  pay: fn(async () => true).mockName('payCost'),
  finish: fn(async () => true).mockName('finishPaying'),
  adjust: fn(() => true).mockName('adjustCounters'),
  submit: fn(async () => true).mockName('submitCounters'),
  cancel: fn(async () => true).mockName('cancelPayment'),
}

const cardNameControls = {
  edit: fn(() => true).mockName('editCardName'),
  submit: fn(async () => true).mockName('submitCardName'),
}

const distributionControls = {
  adjust: fn(() => true).mockName('adjustDistribution'),
  submit: fn(async () => true).mockName('submitDistribution'),
}

const orderControls = {
  toggle: fn(() => true).mockName('toggleOrder'),
  submit: fn(async () => true).mockName('submitOrder'),
}

type Globals = Record<string, unknown>

/** Each story case's board; the variant cases read their toolbar global first, then their arg. */
const caseBoards = {
  targeting: () => targetingBoard(),
  casting: (args: DecisionStoryArgs, globals: Globals) =>
    castingBoard((globals['castingVariant'] as CastingVariant | undefined) ?? args.castingVariant),
  selection: (args: DecisionStoryArgs, globals: Globals) =>
    selectionBoard(
      (globals['selectionVariant'] as SelectionVariant | undefined) ?? args.selectionVariant,
    ),
  scry: () => scryBoard(),
  replacement: () => replacementBoard(),
  'pay for X': (args: DecisionStoryArgs, globals: Globals) =>
    numericInputBoard(
      (globals['numericInputVariant'] as NumericInputVariant | undefined) ??
        args.numericInputVariant,
    ),
  combat: () => combatBoard(),
  'opening hand': () => openingHandBoard(),
  'player target': () => playerTargetBoard(),
  'mulligan bottom': () => mulliganBottomBoard(),
  blockers: () => blockersBoard(),
  'damage assignment': () => damageAssignmentBoard(),
  'pay costs': () => paymentBoard(),
  'card name': () => cardNameBoard(),
  distribution: () => distributionBoard(),
  order: () => orderBoard(),
}

/** The fixture controls for each prompt kind the stories open. */
const promptControls: {
  [Binding in PromptBinding as Binding['kind']]?: NonNullable<Binding['controls']>
} = {
  mulligan: openingHandControls,
  attackers: attackerControls,
  numericInput: numericControls,
  castingOptions: castingControls,
  selectN: selectionControls,
  targets: targetControls,
  group: groupControls,
  blockers: blockerControls,
  assignDamage: damageControls,
  payCosts: paymentControls,
  cardNameInput: cardNameControls,
  distribution: distributionControls,
  order: orderControls,
}

function promptBinding(prompt: BoardSnapshot['prompt']): PromptBinding | null {
  const controls = prompt ? promptControls[prompt.kind as PromptBinding['kind']] : undefined
  return prompt && controls
    ? ({ kind: prompt.kind, view: prompt, controls } as PromptBinding)
    : null
}

/** Every button of the prompt tray is inside the viewport, at whatever size the story renders. */
async function expectTrayOnScreen(canvasElement: HTMLElement, kind: string) {
  const prompt = canvasElement.querySelector<HTMLElement>(`[data-prompt="${kind}"]`)!
  const offScreen = () =>
    within(prompt)
      .getAllByRole('button')
      .filter((button) => {
        const box = button.getBoundingClientRect()
        return (
          box.top < 0 ||
          box.left < 0 ||
          box.bottom > window.innerHeight ||
          box.right > window.innerWidth
        )
      })
      .map((button) => button.textContent)
  await waitFor(() => expect(offScreen()).toEqual([]))
  return within(prompt)
}

const meta = {
  title: 'Gameplay/Decisions',
  id: 'decisions',
  parameters: { layout: 'fullscreen' },
  args: {
    case: 'targeting',
    castingVariant: 'single mode',
    numericInputVariant: 'minimum',
    selectionVariant: 'text choices',
    onLegalAction: fn(),
  },
  argTypes: {
    case: { control: false, table: { disable: true } },
    castingVariant: {
      control: { type: 'inline-radio' },
      options: ['single mode', 'multiple modes', 'optional modes', 'refused mana choices'],
    },
    numericInputVariant: {
      control: { type: 'inline-radio' },
      options: ['minimum', 'chosen', 'maximum', 'waiting'],
    },
    selectionVariant: {
      control: { type: 'inline-radio' },
      options: ['text choices', 'card choices', 'legend rule', 'zone search'],
    },
    onLegalAction: { table: { disable: true } },
  },
  render: (args, { globals }) => {
    const board = caseBoards[args.case](args, globals)
    return (
      <BoardStory
        board={board}
        onLegalAction={args.onLegalAction}
        promptBinding={promptBinding(board.prompt)}
      />
    )
  },
} satisfies Meta<DecisionStoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Targeting: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const prompt = await expectTrayOnScreen(canvasElement, 'targets')
    await waitFor(() => expect(prompt.getByRole('heading')).toHaveFocus())
    targetControls.choose.mockClear()
    const opponent = prompt.getByRole('button', { name: 'Opponent' })
    opponent.focus()
    await expect(opponent).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(targetControls.choose).toHaveBeenCalledTimes(1)
    await expect(opponent).toHaveAttribute('aria-pressed', 'true')
    targetControls.choose.mockClear()
    await userEvent.click(
      within(
        canvasElement.querySelector<HTMLElement>('[data-zone="battlefield"][data-owner="self"]')!,
      ).getByRole('button', { name: /Raging Goblin/ }),
    )
    await userEvent.click(prompt.getByRole('button', { name: 'Raging Goblin' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Target opponent' }))
    await userEvent.click(opponent)
    await expect(targetControls.choose).toHaveBeenCalledTimes(4)
    await expect(targetControls.choose.mock.calls[0]).toEqual(targetControls.choose.mock.calls[1])
    await expect(targetControls.choose.mock.calls[2]).toEqual(targetControls.choose.mock.calls[3])
  },
  args: { case: 'targeting' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Is the source clear, are grouped counts legible, and does the selected player stay connected to the stack? Fixture clicks report exact candidates without advancing game state.',
      },
    },
  },
}

export const PlayerTarget: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const panel = canvasElement.querySelector<HTMLElement>('[data-prompt="targets"]')!
    const prompt = within(panel)
    await waitFor(() => expect(prompt.getByRole('heading')).toHaveFocus())
    targetControls.choose.mockClear()
    // A creature is not an offered target: the click says why and chooses nothing.
    await userEvent.click(
      within(
        canvasElement.querySelector<HTMLElement>('[data-zone="battlefield"][data-owner="self"]')!,
      ).getByRole('button', { name: /Grizzly Bears/ }),
    )
    await expect(
      await prompt.findByText("Grizzly Bears can't be targeted. Choose a player."),
    ).toBeInTheDocument()
    await expect(targetControls.choose).not.toHaveBeenCalled()
    // The player is a control both in the prompt and on the table.
    await userEvent.click(prompt.getByRole('button', { name: /Opponent/ }))
    await userEvent.click(canvas.getByRole('button', { name: 'Target opponent' }))
    await expect(targetControls.choose).toHaveBeenCalledTimes(2)
    await expect(targetControls.choose.mock.calls[0]).toEqual(targetControls.choose.mock.calls[1])
    await userEvent.click(
      within(
        canvasElement.querySelector<HTMLElement>('[data-zone="battlefield"][data-owner="self"]')!,
      ).getByRole('button', { name: /Grizzly Bears/ }),
    )
    await expect(
      await prompt.findByText("Grizzly Bears can't be targeted. Choose a player."),
    ).toBeInTheDocument()
  },
  name: 'Player target',
  args: { case: 'player target' },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'When only a player can be chosen, does the choice read as a control, both in the prompt and on the opponent portrait?',
      },
    },
  },
}

export const Casting: Story = {
  play: async ({ canvasElement, args, globals }) => {
    const canvas = within(canvasElement)
    const variant = globals['castingVariant'] ?? args.castingVariant
    if (variant === 'refused mana choices') {
      await expect(
        canvas.getByText("Couldn't pay with those choices. Choose another way to pay."),
      ).toHaveAttribute('aria-live', 'polite')
    } else if (variant === 'multiple modes') {
      await expect(
        canvas.getByRole('button', { name: '+ {1} — Destroy target enchantment. Unavailable' }),
      ).toBeDisabled()
      const submit = canvas.getByRole('button', { name: 'Submit modes' })
      await expect(submit).toBeEnabled()
      castingControls.submitModalOptions.mockClear()
      await userEvent.click(submit)
      await expect(castingControls.submitModalOptions).toHaveBeenCalledTimes(1)
    } else {
      const option = canvas.getByRole('button', {
        name: "Blizzard — {0} — Return target creature to its owner's hand.",
      })
      await expect(option).toHaveAttribute('data-cto-id', '9')
      await expect(option).toHaveAttribute('data-grp-id', '189134')
      await expect(option).toHaveAttribute('data-ability-grp-id', '189137')
      castingControls.chooseModalOption.mockClear()
      await userEvent.click(option)
      await expect(castingControls.chooseModalOption).toHaveBeenCalledTimes(1)
    }
  },
  args: { case: 'casting' },
  parameters: {
    controls: { include: ['castingVariant'] },
    modes: {
      'multiple modes': {
        castingVariant: 'multiple modes',
      },
      'refused mana choices': {
        castingVariant: 'refused mana choices',
      },
    },
    docs: {
      description: {
        story:
          'Are single-choice costs and bounded multi-mode costs readable without exposing protocol vocabulary? Switch between the two casting contracts; fixture callbacks are reported without simulating payment.',
      },
    },
  },
}

export const Selection: Story = {
  play: async ({ canvasElement, args, globals }) => {
    await waitFor(() =>
      expect(
        within(canvasElement.querySelector<HTMLElement>('[data-prompt]')!).getByRole('heading'),
      ).toHaveFocus(),
    )
    if ((globals['selectionVariant'] ?? args.selectionVariant) === 'card choices') {
      const choice = within(
        canvasElement.querySelector<HTMLElement>('[data-prompt="selectN"]')!,
      ).getByRole('button', { name: 'Lightning Bolt' })
      selectionControls.toggle.mockClear()
      choice.focus()
      await expect(choice).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await expect(selectionControls.toggle).toHaveBeenCalledTimes(1)
      await expect(
        await screen.findByRole('complementary', { name: 'Lightning Bolt inspection' }),
      ).toBeInTheDocument()
      choice.blur()
      await waitFor(() =>
        expect(
          screen.queryByRole('complementary', { name: 'Lightning Bolt inspection' }),
        ).not.toBeInTheDocument(),
      )
      await userEvent.hover(choice)
      await expect(
        await screen.findByRole('complementary', { name: 'Lightning Bolt inspection' }),
      ).toBeInTheDocument()
      await userEvent.unhover(choice)
    } else if ((globals['selectionVariant'] ?? args.selectionVariant) === 'legend rule') {
      const choices = canvasElement.querySelectorAll('[data-prompt="selectN"] [data-choice-id]')
      await expect(choices).toHaveLength(2)
      await expect(choices[0]).not.toHaveTextContent('Token')
      await expect(choices[1]).toHaveTextContent('Token copy')
    } else {
      const choices = canvasElement.querySelectorAll('[data-prompt="selectN"] [data-choice-id]')
      await expect(choices).toHaveLength(3)
      await expect(choices[0]).not.toHaveAttribute('data-instance-id')
    }
  },
  args: { case: 'selection' },
  parameters: {
    controls: { include: ['selectionVariant'] },
    modes: {
      'card choices': {
        selectionVariant: 'card choices',
      },
      'legend rule': {
        selectionVariant: 'legend rule',
      },
    },
    docs: {
      description: {
        story:
          'Can players distinguish static text choices from inspectable card choices while preserving exact identities? Switch variants, then focus or hover a card-backed option.',
      },
    },
  },
}

export const ZoneSearch: Story = {
  play: async ({ canvasElement }) => {
    const prompt = within(canvasElement.querySelector<HTMLElement>('[data-prompt="selectN"]')!)
    await expect(prompt.getByRole('button', { name: "Don't search" })).toBeEnabled()
  },
  name: 'Zone search',
  args: { case: 'selection', selectionVariant: 'zone search' },
  parameters: {
    controls: { disable: true },
    docs: {
      description: { story: 'Can a player see how to skip an optional search?' },
    },
  },
}

export const OptionalModes: Story = {
  play: async ({ canvasElement }) => {
    const prompt = within(
      canvasElement.querySelector<HTMLElement>('[data-prompt="castingOptions"]')!,
    )
    await expect(prompt.getByRole('button', { name: 'Continue with no mode' })).toBeEnabled()
  },
  name: 'Optional modes',
  args: { case: 'casting', castingVariant: 'optional modes' },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story: 'Does the submit button say what happens when no mode is chosen?',
      },
    },
  },
}

export const Scry: Story = {
  play: async ({ canvasElement }) => {
    const prompt = canvasElement.querySelector<HTMLElement>('[data-prompt="group"]')!
    await waitFor(() => expect(within(prompt).getByRole('heading')).toHaveFocus())
    const row = prompt.querySelector<HTMLElement>('[data-card="Grizzly Bears"]')!
    const inspection = { name: 'Grizzly Bears inspection' }
    await userEvent.hover(row)
    await expect(await screen.findByRole('complementary', inspection)).toBeInTheDocument()
    await userEvent.unhover(row)
    await waitFor(() => expect(screen.queryByRole('complementary', inspection)).toBeNull())
    within(row).getAllByRole('button')[0]!.focus()
    await expect(await screen.findByRole('complementary', inspection)).toBeInTheDocument()
    // The tray lowers to its heading so the table can be read, and comes back.
    await userEvent.click(within(prompt).getByRole('button', { name: 'View table' }))
    await waitFor(() => expect(prompt).toHaveAttribute('data-aside', 'true'))
    await waitFor(() => expect(row).not.toBeVisible())
    await userEvent.click(await within(prompt).findByRole('button', { name: 'Back to choices' }))
    await waitFor(() => expect(prompt).not.toHaveAttribute('data-aside'))
    await waitFor(() => expect(row).toBeVisible())
  },
  args: { case: 'scry' },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Can a player read the library card they are scrying? Hover or focus its row to open the card preview.',
      },
    },
  },
}

export const Replacement: Story = {
  args: { case: 'replacement' },
  play: async ({ canvasElement }) => {
    // At every size this story renders in, the tray keeps each of its buttons on screen.
    const prompt = canvasElement.querySelector<HTMLElement>('[data-prompt]')!
    const offScreen = () =>
      within(prompt)
        .getAllByRole('button')
        .filter((button) => {
          const box = button.getBoundingClientRect()
          return (
            box.top < 0 ||
            box.left < 0 ||
            box.bottom > window.innerHeight ||
            box.right > window.innerWidth
          )
        })
        .map((button) => button.textContent)
    await expect(within(prompt).getAllByRole('button').length).toBeGreaterThan(2)
    await waitFor(() => expect(offScreen()).toEqual([]))
  },
  parameters: {
    modes: {
      phonePortrait: { viewport: { width: 390, height: 844 } },
      phoneLandscape: { viewport: { width: 844, height: 390 } },
    },
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Can a player distinguish competing replacement effects by their source and effect text while the exact response identity stays out of visible copy?',
      },
    },
  },
}

export const PayForX: Story = {
  play: async ({ canvasElement, args, globals }) => {
    const canvas = within(canvasElement)
    const variant = globals['numericInputVariant'] ?? args.numericInputVariant
    if (variant === 'waiting') {
      const prompt = within(
        canvasElement.querySelector<HTMLElement>('[data-prompt="numericInput"]')!,
      )
      // Reading the table stays possible while an answer is on its way; answering does not.
      const viewTable = prompt.getByRole('button', { name: 'View table' })
      await expect(viewTable).toBeEnabled()
      for (const button of prompt.getAllByRole('button')) {
        if (button !== viewTable) {
          await expect(button).toBeDisabled()
        }
      }
    } else {
      await expect(canvas.getByRole('button', { name: 'Decrease X' }))[
        variant === 'minimum' ? 'toBeDisabled' : 'toBeEnabled'
      ]()
      await expect(canvas.getByRole('button', { name: 'Increase X' }))[
        variant === 'maximum' ? 'toBeDisabled' : 'toBeEnabled'
      ]()
    }
  },
  name: 'Pay for X',
  args: { case: 'pay for X' },
  parameters: {
    controls: { include: ['numericInputVariant'] },
    modes: {
      maximum: { numericInputVariant: 'maximum' },
      waiting: { numericInputVariant: 'waiting' },
    },
    docs: {
      description: {
        story:
          'Are the lower and upper bounds, a chosen value, and the waiting state clear for an X payment? Switch configurations to inspect each state; fixture callbacks are reported without submitting payment.',
      },
    },
  },
}

export const Combat: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectTrayOnScreen(canvasElement, 'attackers')
    await waitFor(() =>
      expect(canvas.getByRole('heading', { name: 'Declare attackers' })).toHaveFocus(),
    )
    if (window.matchMedia('(max-width: 600px)').matches) {
      // Upright, the docked decision brings its attackers into view above the sheet, without Fit board.
      const view = canvas.getByRole('group', { name: 'Battlefield view' }).getBoundingClientRect()
      const attacker = () =>
        canvasElement
          .querySelector<HTMLElement>(
            '[data-zone="battlefield"][data-owner="self"] [data-card="Raging Goblin"]',
          )!
          .getBoundingClientRect()
      await waitFor(async () => {
        const box = attacker()
        await expect({
          inView: box.top >= view.top - 1 && box.bottom <= view.bottom + 1,
          readable: box.width >= 56,
        }).toEqual({ inView: true, readable: true })
      })
      await expect(canvas.queryByRole('button', { name: 'Fit board' })).not.toBeInTheDocument()
    }
    const choice = canvasElement.querySelector<HTMLButtonElement>(
      '[data-prompt="attackers"] [data-option-index]',
    )!
    attackerControls.choose.mockClear()
    attackerControls.submit.mockClear()
    choice.focus()
    await userEvent.keyboard('{Enter}')
    await expect(attackerControls.choose).toHaveBeenCalledTimes(1)
    await expect(
      await screen.findByRole('complementary', { name: 'Raging Goblin inspection' }),
    ).toBeVisible()
    choice.blur()
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Raging Goblin inspection' }),
      ).not.toBeInTheDocument(),
    )
    await userEvent.click(
      canvasElement.querySelector<HTMLElement>(
        '[data-zone="battlefield"][data-owner="self"] [data-card="Raging Goblin"]',
      )!,
    )
    await expect(attackerControls.choose).toHaveBeenCalledTimes(2)
    await expect(attackerControls.choose.mock.calls[0]).toEqual(
      attackerControls.choose.mock.calls[1],
    )
    await userEvent.click(canvas.getByRole('button', { name: 'Submit attackers' }))
    await expect(attackerControls.submit).toHaveBeenCalledTimes(1)
  },
  args: { case: 'combat' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Can a player recognize the selected attacker, its recipient, and the commit action? Fixture callbacks report the supplied attacker identity without resolving combat.',
      },
    },
  },
}

function ClosingDecisionStory({ onLegalAction }: Pick<DecisionStoryArgs, 'onLegalAction'>) {
  const [board, setBoard] = useState<BoardSnapshot>(() => {
    // A combat on a board crowded enough that its fitted view shrinks the cards.
    const combat = combatBoard()
    const crowded = crowdedBoard('dense support')
    return {
      ...combat,
      battlefield: [...combat.battlefield, ...crowded.battlefield],
      opponentBattlefield: crowded.opponentBattlefield,
    }
  })
  return (
    <>
      <BoardStory
        board={board}
        onLegalAction={onLegalAction}
        promptBinding={promptBinding(board.prompt)}
      />
      <FixtureControls>
        <button type="button" onClick={() => setBoard({ ...board, prompt: null })}>
          Close the decision
        </button>
      </FixtureControls>
    </>
  )
}

export const ClosingDecision: Story = {
  render: (args) => <ClosingDecisionStory onLegalAction={args.onLegalAction} />,
  play: async ({ canvasElement }) => {
    if (!window.matchMedia('(max-width: 600px)').matches) {
      return
    }
    // Upright, a docked decision zooms to its lanes without Fit board; closing it returns the whole board.
    const canvas = within(canvasElement)
    const view = canvas.getByRole('group', { name: 'Battlefield view' })
    await expectTrayOnScreen(canvasElement, 'attackers')
    const attacker = canvasElement.querySelector<HTMLElement>(
      '[data-zone="battlefield"][data-owner="self"] [data-card="Raging Goblin"]',
    )!
    // Fitted, this crowded board draws its cards below 56px; focused, the attacker is readable and in view.
    await waitFor(async () => {
      const box = attacker.getBoundingClientRect()
      const bounds = view.getBoundingClientRect()
      await expect({
        inView: box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1,
        readable: box.width >= 56,
      }).toEqual({ inView: true, readable: true })
    })
    const focused = attacker.getBoundingClientRect().width
    await expect(canvas.queryByRole('button', { name: 'Fit board' })).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: 'Close the decision' }))
    await waitFor(async () => {
      const box = view.querySelector('[data-pan-zoom-content]')!.getBoundingClientRect()
      const bounds = view.getBoundingClientRect()
      await expect({
        whole: box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1,
        smaller: attacker.getBoundingClientRect().width < focused,
      }).toEqual({ whole: true, smaller: true })
    })
    await expect(canvas.queryByRole('button', { name: 'Fit board' })).not.toBeInTheDocument()
  },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story:
          "On an upright phone, does the board zoom to a docked decision's lanes and return to the whole board when the decision closes?",
      },
    },
  },
}

export const OpeningHand: Story = {
  play: async ({ canvasElement }) => {
    const prompt = within(canvasElement.querySelector<HTMLElement>('[data-prompt="mulligan"]')!)
    openingHandControls.keep.mockClear()
    openingHandControls.mulligan.mockClear()
    const keep = prompt.getByRole('button', { name: 'Keep hand' })
    keep.focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(prompt.getByRole('button', { name: 'Mulligan' }))
    await expect(openingHandControls.keep.mock.calls).toEqual([[]])
    await expect(openingHandControls.mulligan.mock.calls).toEqual([[]])
    await expect(
      canvasElement.querySelectorAll('[data-zone="hand"][data-owner="self"] [data-card]'),
    ).toHaveLength(7)
  },
  name: 'Opening hand',
  args: { case: 'opening hand' },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Is a credible opening hand readable before any battlefield state exists? Check card inspection, keep, and mulligan focus order.',
      },
    },
  },
}

export const MulliganBottom: Story = {
  play: async ({ canvasElement }) => {
    const prompt = within(canvasElement.querySelector<HTMLElement>('[data-prompt="group"]')!)
    await waitFor(() => expect(prompt.getByRole('heading')).toHaveFocus())
    await expect(prompt.getAllByRole('button', { pressed: true })).toHaveLength(7)
    await expect(prompt.getByRole('button', { name: 'Put on bottom' })).toBeDisabled()
    await expect(
      within(canvasElement).getByRole('region', { name: 'Put 1 card on the bottom' }),
    ).toHaveAccessibleDescription(
      'Choose 1 card from your hand to put on the bottom of your library. You keep the rest.',
    )
  },
  name: 'Mulligan bottom',
  args: { case: 'mulligan bottom' },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'After a mulligan, does the player see how many cards go to the bottom, where they go, and how many are still to choose?',
      },
    },
  },
}

export const Blockers: Story = {
  play: async ({ canvasElement }) => {
    const prompt = await expectTrayOnScreen(canvasElement, 'blockers')
    blockerControls.choose.mockClear()
    await userEvent.click(prompt.getByRole('button', { name: /Hill Giant/ }))
    await expect(blockerControls.choose).toHaveBeenCalledTimes(1)
    await expect(prompt.getByRole('button', { name: 'Submit blockers' })).toBeEnabled()
  },
  args: { case: 'blockers' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story: 'Can a player tell which attacker their creature would block, and how to commit?',
      },
    },
  },
}

export const DamageAssignment: Story = {
  play: async ({ canvasElement }) => {
    const prompt = await expectTrayOnScreen(canvasElement, 'assignDamage')
    damageControls.adjust.mockClear()
    await userEvent.click(prompt.getByRole('button', { name: 'Assign 1 damage to Hill Giant' }))
    await expect(damageControls.adjust).toHaveBeenCalledTimes(1)
    await expect(prompt.getByRole('button', { name: 'Assign damage' })).toBeDisabled()
  },
  name: 'Damage assignment',
  args: { case: 'damage assignment' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Is it clear how much damage is left to assign between two blockers, and why submit waits?',
      },
    },
  },
}

export const PayCosts: Story = {
  play: async ({ canvasElement }) => {
    const prompt = await expectTrayOnScreen(canvasElement, 'payCosts')
    paymentControls.pay.mockClear()
    await userEvent.click(prompt.getByRole('button', { name: /Llanowar Elves/ }))
    await expect(paymentControls.pay).toHaveBeenCalledTimes(1)
    await expect(prompt.getByRole('button', { name: 'Done paying' })).toBeEnabled()
  },
  name: 'Pay costs',
  args: { case: 'pay costs' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: { story: 'Can a player pick a payment source for the spell, or finish paying?' },
    },
  },
}

export const CardName: Story = {
  play: async ({ canvasElement }) => {
    const prompt = await expectTrayOnScreen(canvasElement, 'cardNameInput')
    await expect(prompt.getByRole('textbox', { name: 'Card name' })).toHaveValue('Llanowar Elves')
    await expect(prompt.getByRole('button', { name: 'Name card' })).toBeEnabled()
  },
  name: 'Card name',
  args: { case: 'card name' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: { story: 'Can a player type a card name and submit it on a small screen?' },
    },
  },
}

export const Distribution: Story = {
  play: async ({ canvasElement }) => {
    const prompt = await expectTrayOnScreen(canvasElement, 'distribution')
    distributionControls.adjust.mockClear()
    await userEvent.click(prompt.getByRole('button', { name: 'Remove 1 from Llanowar Elves' }))
    await expect(distributionControls.adjust).toHaveBeenCalledTimes(1)
    await expect(prompt.getByRole('button', { name: 'Submit distribution' })).toBeEnabled()
  },
  args: { case: 'distribution' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story: 'Is the split between two targets readable, with each amount adjustable?',
      },
    },
  },
}

export const Order: Story = {
  play: async ({ canvasElement }) => {
    const prompt = await expectTrayOnScreen(canvasElement, 'order')
    orderControls.toggle.mockClear()
    await userEvent.click(prompt.getByRole('button', { name: /Counterspell/ }))
    await expect(orderControls.toggle).toHaveBeenCalledTimes(1)
    await expect(prompt.getByRole('button', { name: 'Submit order' })).toBeDisabled()
  },
  args: { case: 'order' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story: 'Can a player see which card goes first and place the rest in order?',
      },
    },
  },
}
