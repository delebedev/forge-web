import type { Meta, StoryObj } from '@storybook/react-vite'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import { installCardNamesForTest, namesOfCards } from '@shared/cards/card-names'
import { feedbackForm, prepareBugReport } from '@shared/feedback'
import { FeedbackDialog } from '@shared/ui/FeedbackDialog'
import { BoardStory, FixtureControls } from './BoardStory'
import { WIDE_TABLE_QUERY } from '../tabletop/wide-table'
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
  splitDefenceBoard,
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
  clear: fn(async () => true).mockName('clearBlocks'),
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
  decline: fn(async () => true).mockName('declinePayment'),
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
  'choose defender': () => combatBoard('choice'),
  'opening hand': () => openingHandBoard(),
  'player target': () => playerTargetBoard(),
  'mulligan bottom': () => mulliganBottomBoard(),
  blockers: () => blockersBoard(),
  'split defence': () => splitDefenceBoard(),
  'crowded defence': () => splitDefenceBoard('crowded'),
  'skipped block picker': () => splitDefenceBoard('skipped'),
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const prompt = within(canvasElement)
    const opponent = prompt.getByRole('button', { name: 'Target opponent' })
    targetControls.choose.mockClear()
    await expect(opponent).toHaveAttribute('aria-pressed', 'true')
    opponent.focus()
    await userEvent.keyboard('{Enter}')
    await expect(targetControls.choose).toHaveBeenCalledTimes(1)
    const goblin = prompt.getByRole('button', { name: /Raging Goblin/ })
    goblin.focus()
    await userEvent.keyboard('{Enter}')
    await expect(targetControls.choose).toHaveBeenCalledTimes(2)
    await expect(targetControls.choose.mock.calls[1]).not.toEqual(
      targetControls.choose.mock.calls[0],
    )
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const canvas = within(canvasElement)
    targetControls.choose.mockClear()
    const bears = canvas.getByRole('button', { name: /Grizzly Bears/ })
    bears.focus()
    await userEvent.keyboard('{Enter}')
    await expect(
      await canvas.findByText("Grizzly Bears can't be targeted. Choose a player."),
    ).toBeVisible()
    await expect(targetControls.choose).not.toHaveBeenCalled()
    await userEvent.click(canvas.getByRole('button', { name: 'Target opponent' }))
    await expect(targetControls.choose).toHaveBeenCalledTimes(1)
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const canvas = within(canvasElement)
    const variant = globals['castingVariant'] ?? args.castingVariant
    if (variant === 'refused mana choices') {
      await expect(
        within(
          canvasElement.querySelector<HTMLElement>('[data-prompt="castingOptions"]')!,
        ).getByText("Couldn't pay with those choices. Choose another way to pay."),
      ).toHaveAttribute('aria-live', 'polite')
    } else if (variant === 'multiple modes') {
      await expect(
        canvas.getByRole('button', {
          name: 'Destroy target enchantment. Unavailable Additional cost {1}',
        }),
      ).toBeDisabled()
      const submit = canvas.getByRole('button', { name: 'Submit modes' })
      await expect(submit).toBeEnabled()
      castingControls.submitModalOptions.mockClear()
      await userEvent.click(submit)
      await expect(castingControls.submitModalOptions).toHaveBeenCalledTimes(1)
    } else {
      const option = canvas.getByRole('button', {
        name: "Blizzard — Return target creature to its owner's hand.",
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

function ResizableModes({ onLegalAction }: Pick<DecisionStoryArgs, 'onLegalAction'>) {
  const [chosen, setChosen] = useState<number[]>([])
  const [submissions, setSubmissions] = useState<string[]>([])
  const board = castingBoard('multiple modes')
  const prompt = board.prompt
  if (prompt?.kind !== 'castingOptions') {
    throw new Error('Expected the multiple modes fixture')
  }
  const view = {
    ...prompt,
    source: { instanceId: board.stack[0]!.instanceId, name: board.stack[0]!.name },
    castingOptions: prompt.castingOptions.map((option) => ({
      ...option,
      modalOptions: option.modalOptions.map((mode) => ({
        ...mode,
        rulesText: mode.rulesText ?? mode.label,
        selected: chosen.includes(mode.index),
      })),
    })),
  }
  return (
    <>
      <BoardStory
        board={{ ...board, prompt: view }}
        onLegalAction={onLegalAction}
        promptBinding={{
          kind: 'castingOptions',
          view,
          controls: {
            ...castingControls,
            toggleModalOption: (_option, { index }) => {
              setChosen((current) =>
                current.includes(index)
                  ? current.filter((mode) => mode !== index)
                  : [...current, index],
              )
              return true
            },
            submitModalOptions: async (option) => {
              const modes = option.modalOptions
                .filter((mode) => mode.selected)
                .map((mode) => mode.index)
              setSubmissions((previous) => [...previous, modes.join(',')])
              return true
            },
          },
        }}
      />
      <output aria-label="Submitted modes">{submissions.join(' / ')}</output>
    </>
  )
}

export const ResizeDraft: Story = {
  render: ({ onLegalAction }) => <ResizableModes onLegalAction={onLegalAction} />,
  parameters: { controls: { disable: true } },
}

export const Selection: Story = {
  play: async ({ canvasElement, args, globals }) => {
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const variant = globals['selectionVariant'] ?? args.selectionVariant
    if (variant === 'card choices') {
      const choice = canvasElement.querySelector<HTMLElement>('#hand [data-card="Lightning Bolt"]')!
      selectionControls.toggle.mockClear()
      choice.focus()
      await userEvent.keyboard('{Enter}')
      await expect(selectionControls.toggle).toHaveBeenCalledTimes(1)
      await expect(
        await screen.findByRole('complementary', { name: 'Lightning Bolt inspection' }),
      ).toBeVisible()
      choice.blur()
      await waitFor(() =>
        expect(
          screen.queryByRole('complementary', { name: 'Lightning Bolt inspection' }),
        ).toBeNull(),
      )
    } else {
      const choices = canvasElement.querySelectorAll('[data-prompt="selectN"] [data-choice-id]')
      if (variant === 'legend rule') {
        await expect(choices).toHaveLength(2)
        await expect(choices[0]).not.toHaveTextContent('Token')
        await expect(choices[1]).toHaveTextContent('Token copy')
      } else {
        await expect(choices).toHaveLength(3)
        await expect(choices[0]).not.toHaveAttribute('data-instance-id')
      }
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const canvas = within(canvasElement)
    const dialog = within(await canvas.findByRole('dialog'))
    groupControls.move.mockClear()
    const bottom = dialog.getByRole('button', { name: 'Bottom of library' })
    await userEvent.click(bottom)
    await expect(groupControls.move).toHaveBeenCalledTimes(1)
    await userEvent.click(dialog.getByRole('button', { name: 'Inspect Grizzly Bears' }))
    await expect(
      await screen.findByRole('complementary', { name: 'Grizzly Bears inspection' }),
    ).toBeVisible()
    const inspection = await canvas.findByRole('dialog', { name: 'Card details' })
    await userEvent.click(within(inspection).getByRole('button', { name: 'Return to table' }))
    await waitFor(() => expect(inspection).not.toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: 'View battlefield' }))
    await expect(bottom).not.toBeVisible()
    await userEvent.click(await canvas.findByRole('button', { name: 'Return to choices' }))
    await expect(bottom).toBeVisible()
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

export const DecisionDuringFeedback: Story = {
  name: 'Decision during feedback',
  args: { case: 'scry' },
  decorators: [
    (Story) => (
      <>
        <Story />
        <FeedbackDialog />
      </>
    ),
  ],
  beforeEach: () => {
    feedbackForm.open(prepareBugReport({ source: 'board' }))
    return feedbackForm.close
  },
  play: async ({ canvasElement }) => {
    const decision = await waitFor(() => {
      const dialog = canvasElement.querySelector<HTMLDialogElement>('dialog[data-prompt="group"]')
      if (!dialog) {
        throw new Error('The decision has not arrived')
      }
      return dialog
    })
    const feedback = await screen.findByRole('dialog', { name: 'Feedback' })
    await expect(feedback).toBeVisible()
    // The form's address holds the match id, so visit recordings leave it out.
    await expect(feedback).toHaveClass('rr-block')
    await expect(decision).not.toBeVisible()
    await userEvent.click(within(feedback).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(decision).toBeVisible())
    await expect(within(decision).getByRole('button', { name: 'Bottom of library' })).toBeEnabled()
  },
  parameters: {
    controls: { disable: true },
    docs: {
      description: { story: 'Does a decision wait until the player has closed the feedback form?' },
    },
  },
}

export const Replacement: Story = {
  args: { case: 'replacement' },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const choice = canvasElement.querySelector<HTMLButtonElement>(
      '#blockers [data-card="Raging Goblin"]',
    )!
    attackerControls.choose.mockClear()
    attackerControls.submit.mockClear()
    await expect(choice).toHaveAttribute('aria-pressed', 'true')
    choice.focus()
    await userEvent.keyboard('{Enter}')
    await expect(attackerControls.choose).toHaveBeenCalledTimes(1)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Attack with 1' }))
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

export const CheckZonesBeforeAttacking: Story = {
  args: { case: 'choose defender' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    attackerControls.choose.mockClear()
    const goblin = await canvas.findByRole('button', { name: /Raging Goblin/ })
    goblin.focus()
    await userEvent.keyboard('{Enter}')
    const heading = { name: 'Attack with Raging Goblin' }
    await expect(await canvas.findByRole('heading', heading)).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Your life and zones' }))
    const zones = await canvas.findByRole('dialog', { name: 'Your zones' })
    await userEvent.click(within(zones).getByRole('button', { name: 'Return to table' }))
    await expect(canvas.getByRole('heading', heading)).toBeVisible()
    await expect(attackerControls.choose).not.toHaveBeenCalled()

    const walker = canvas.getByRole('button', { name: /Liliana of the Veil/ })
    walker.focus()
    await userEvent.keyboard('{Enter}')
    await expect(attackerControls.choose).toHaveBeenCalledTimes(1)
    await expect(attackerControls.choose).toHaveBeenCalledWith(
      expect.objectContaining({
        attackerInstanceId: Number(goblin.dataset['instanceId']),
        damageRecipient: { type: 2, planeswalkerInstanceId: Number(walker.dataset['instanceId']) },
      }),
    )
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const canvas = within(canvasElement)
    const attacker = canvasElement.querySelector('#blockers [data-card="Raging Goblin"]')
    await expect(attacker).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(canvas.getByRole('button', { name: 'Close the decision' }))
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeNull())
    await expect(
      canvasElement.querySelector('#blockers [data-card="Raging Goblin"]'),
    ).not.toHaveAttribute('aria-pressed')
    await expect(canvas.getByRole('button', { name: 'Next' })).toBeEnabled()
  },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story: 'When the attack decision closes, do its highlights and controls retire together?',
      },
    },
  },
}

export const OpeningHand: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const prompt = within(canvasElement.querySelector<HTMLElement>('[data-prompt="mulligan"]')!)
    await waitFor(async () => {
      const faces = [...canvasElement.querySelectorAll('#hand [data-card] .face')]
      await expect(faces).toHaveLength(7)
      await expect(
        faces.every((face) => {
          const bounds = face.getBoundingClientRect()
          return face.textContent?.trim() && bounds.width > 0 && bounds.height > bounds.width
        }),
      ).toBe(true)
    })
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const prompt = await within(canvasElement).findByRole('dialog', {
      name: 'Put 1 card on the bottom',
    })
    await expect(prompt).toHaveAccessibleDescription('0 of 1 selected')
    await expect(within(prompt).getByRole('button', { name: 'Confirm' })).toBeDisabled()
    const hand = prompt.querySelectorAll<HTMLButtonElement>('#hand [data-card]')
    await expect(hand).toHaveLength(7)
    groupControls.move.mockClear()
    hand[0]!.focus()
    await userEvent.keyboard('{Enter}')
    await expect(groupControls.move).toHaveBeenCalledWith(Number(hand[0]!.dataset['id']), 1)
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const prompt = within(canvasElement)
    blockerControls.choose.mockClear()
    prompt.getByRole('button', { name: /Grizzly Bears/ }).focus()
    await userEvent.keyboard('{Enter}')
    const giant = canvasElement.querySelector<HTMLElement>('#attackers [data-card="Hill Giant"]')!
    giant.focus()
    await userEvent.keyboard('{Enter}')
    await expect(blockerControls.choose).toHaveBeenCalledTimes(1)
    await expect(blockerControls.choose).toHaveBeenCalledWith(
      expect.anything(),
      Number(giant.dataset['id']),
    )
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

export const SplitDefence: Story = {
  args: { case: 'split defence' },
  play: async ({ canvasElement }) => {
    const pieceId = (name: string) =>
      canvasElement.querySelector<HTMLElement>(`[data-piece][data-card="${name}"]`)?.dataset['id']
    const link = (kind: string, name: string) =>
      canvasElement.querySelector(`[data-kind="${kind}"] [data-from="${pieceId(name)}"]`)
    await waitFor(() =>
      expect(link('trample', 'Colossal Dreadmaw')).toHaveAttribute('data-to', 'self'),
    )
    await expect(link('attack', 'Hill Giant')).toBeNull()
    await expect(link('attack', 'Raging Goblin')).toHaveAttribute('data-to', 'self')
    await expect(link('block', 'Rootwalla')).toHaveAttribute(
      'data-to',
      pieceId('Colossal Dreadmaw'),
    )
  },
  parameters: { controls: { disable: true }, modes: { phonePortrait } },
}

export const CrowdedDefence: Story = {
  args: { case: 'crowded defence' },
  parameters: { controls: { disable: true } },
}

export const SkippedBlockPicker: Story = {
  args: { case: 'skipped block picker' },
  parameters: { controls: { disable: true } },
}

export const DamageAssignment: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    // The damage rows render in their own React root, after the board has announced the prompt.
    const increase = await within(canvasElement).findByRole('button', {
      name: 'Assign 1 damage to Hill Giant',
    })
    const prompt = await expectTrayOnScreen(canvasElement, 'assignDamage')
    damageControls.adjust.mockClear()
    await userEvent.click(increase)
    await expect(damageControls.adjust).toHaveBeenCalledTimes(1)
    await expect(damageControls.adjust).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'Hill Giant' }),
      1,
    )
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const prompt = await expectTrayOnScreen(canvasElement, 'payCosts')
    const forests = prompt.getAllByRole('button', { name: /^Forest$/ })
    await expect(forests).toHaveLength(2)
    if (window.matchMedia(WIDE_TABLE_QUERY).matches) {
      const [first, second] = forests as [HTMLElement, HTMLElement]
      const piece = (row: HTMLElement) =>
        canvasElement.querySelector(`[data-piece][data-instance-id="${row.dataset['instanceId']}"]`)
      const source = piece(second)
      const other = piece(first)
      await expect(source).toBeInTheDocument()
      await expect(other).toBeInTheDocument()
      const highlight = 'data-inspected-source'

      await userEvent.hover(second)
      await waitFor(() => expect(source).toHaveAttribute(highlight))
      await expect(other).not.toHaveAttribute(highlight)
      await userEvent.unhover(second)
      await waitFor(() => expect(source).not.toHaveAttribute(highlight))

      first.focus()
      await userEvent.tab()
      await expect(second).toHaveFocus()
      await waitFor(() => expect(source).toHaveAttribute(highlight))
      await expect(other).not.toHaveAttribute(highlight)
      await userEvent.tab()
      await waitFor(() => expect(source).not.toHaveAttribute(highlight))
    }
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
  beforeEach: () => {
    installCardNamesForTest(
      namesOfCards([
        { name: 'Magus of the Llanowar' },
        { name: 'Llanowar Tribe' },
        { name: 'Llanowar Elves' },
        { name: 'Lightning Bolt' },
      ]),
    )
    return () => installCardNamesForTest(null)
  },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const prompt = await expectTrayOnScreen(canvasElement, 'cardNameInput')
    const field = prompt.getByRole('combobox', { name: 'Card name' })
    await expect(field).toHaveFocus()
    await waitFor(() =>
      expect(prompt.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'Llanowar Elves',
        'Llanowar Tribe',
        'Magus of the Llanowar',
      ]),
    )
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect(cardNameControls.edit).toHaveBeenLastCalledWith('Llanowar Tribe')
    await expect(cardNameControls.submit).toHaveBeenCalledTimes(1)
    await userEvent.click(prompt.getByRole('option', { name: 'Llanowar Elves' }))
    await expect(cardNameControls.edit).toHaveBeenLastCalledWith('Llanowar Elves')
    await expect(cardNameControls.submit).toHaveBeenCalledTimes(2)
  },
  name: 'Card name',
  args: { case: 'card name' },
  parameters: {
    modes: { phonePortrait },
    controls: { disable: true },
    docs: {
      description: {
        story: 'Can a player type part of a card name and pick the card, by keyboard or pointer?',
      },
    },
  },
}

export const Distribution: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const prompt = await expectTrayOnScreen(canvasElement, 'distribution')
    distributionControls.adjust.mockClear()
    await userEvent.click(prompt.getByRole('button', { name: 'Decrease Llanowar Elves' }))
    await expect(distributionControls.adjust).toHaveBeenCalledTimes(1)
    await expect(prompt.getByRole('button', { name: 'Confirm split' })).toBeEnabled()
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
    await waitFor(() => expect(canvasElement.querySelector('[data-prompt]')).toBeInTheDocument())
    const prompt = await expectTrayOnScreen(canvasElement, 'order')
    orderControls.toggle.mockClear()
    await userEvent.click(prompt.getByRole('button', { name: /^Counterspell/ }))
    await expect(orderControls.toggle).toHaveBeenCalledTimes(1)
    await expect(prompt.getByRole('button', { name: 'Confirm order' })).toBeDisabled()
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

function ModeComparison({
  repeat,
  onLegalAction,
}: Pick<DecisionStoryArgs, 'onLegalAction'> & { repeat: boolean }) {
  const [counts, setCounts] = useState([0, 0, 0])
  const board = castingBoard(repeat ? 'optional modes' : 'single mode')
  const prompt = board.prompt
  if (prompt?.kind !== 'castingOptions') {
    throw new Error('Missing casting choices')
  }
  const spell = board.stack[0]!
  const imageUrl = repeat
    ? 'https://cards.scryfall.io/normal/front/f/5/f5713bb4-bdd9-4253-b6b9-e590532ed773.jpg'
    : 'https://cards.scryfall.io/normal/front/9/d/9dabd626-7ec3-4913-babb-d5d3fd5e32d5.jpg'
  const rulesText = prompt.castingOptions[0]!.modalOptions.map((mode) => mode.label).join('\n')
  const spent = counts.reduce((sum, count, i) => sum + count * (i + 1), 0)
  const view = {
    ...prompt,
    source: { instanceId: spell.instanceId, name: spell.name },
    castingOptions: prompt.castingOptions.map((option) => ({
      ...option,
      weighted: repeat,
      spent,
      modalOptions: option.modalOptions.map((mode, i) => ({
        ...mode,
        weight: repeat ? i + 1 : undefined,
        rulesText: mode.rulesText ?? mode.label,
        selected: counts[i]! > 0,
        selectedCount: counts[i]!,
        selectable: !repeat || spent + i + 1 <= 5,
      })),
    })),
  }
  return (
    <BoardStory
      board={{ ...board, stack: [{ ...spell, rulesText, artwork: { imageUrl } }], prompt: view }}
      onLegalAction={onLegalAction}
      promptBinding={{
        kind: 'castingOptions',
        view,
        controls: {
          ...castingControls,
          adjustModalOption: (_option, mode, delta) => {
            setCounts((previous) => previous.map((n, i) => (i === mode.index ? n + delta : n)))
            return true
          },
        },
      }}
    />
  )
}

export const IceMagic: Story = {
  render: ({ onLegalAction }) => <ModeComparison repeat={false} onLegalAction={onLegalAction} />,
}

export const SeasonOfWeaving: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const button = (name: string) => canvas.findByRole('button', { name })
    await userEvent.click(await button('Increase mode 1'))
    await userEvent.click(await button('Increase mode 2'))
    await userEvent.click(await button('View battlefield'))
    await userEvent.click(await button('Return to Season of Weaving'))
    await expect(await canvas.findByText('3 of 5 paws spent')).toBeVisible()
    await expect(await button('Increase mode 3')).toBeDisabled()
    await expect(await button('Confirm modes')).toBeEnabled()
    await userEvent.click(await button('Decrease mode 2'))
    await userEvent.click(await button('Decrease mode 1'))
  },
  render: ({ onLegalAction }) => <ModeComparison repeat onLegalAction={onLegalAction} />,
}
