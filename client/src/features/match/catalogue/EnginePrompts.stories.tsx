import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type ReactElement } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ActionType, ClientMessageType, ManaColor, OptionResponse } from '@engine/generated/gre'
import type { SavedMessages } from '@engine/testing/saved-messages'
import cardType from '@engine/testing/saved-messages/choose-card-type.json'
import openColor from '@engine/testing/saved-messages/choose-color.json'
import colorQuestion from '@engine/testing/saved-messages/color-question-in-payment.json'
import colorQuestionUnpaid from '@engine/testing/saved-messages/color-question-payment-left.json'
import colorless from '@engine/testing/saved-messages/colorless-protection.json'
import fabricate from '@engine/testing/saved-messages/fabricate-counter-or-servo.json'
import graveyardTargets from '@engine/testing/saved-messages/graveyard-targets.json'
import lifeCost from '@engine/testing/saved-messages/life-or-discard-cost.json'
import lostKeywords from '@engine/testing/saved-messages/lost-keywords.json'
import menaceOneBlocker from '@engine/testing/saved-messages/menace-one-blocker.json'
import menaceTwoBlockers from '@engine/testing/saved-messages/menace-two-blockers.json'
import order from '@engine/testing/saved-messages/order-library-cards.json'
import counters from '@engine/testing/saved-messages/remove-counters.json'
import ring from '@engine/testing/saved-messages/ring-bearer-leaves.json'
import search from '@engine/testing/saved-messages/search-may-fail.json'
import fromArtifacts from '@engine/testing/saved-messages/protection-from-artifacts.json'
import fromRed from '@engine/testing/saved-messages/protection-from-red.json'
import manaChoice from '@engine/testing/saved-messages/protection-mana-choice.json'
import qualityChoice from '@engine/testing/saved-messages/protection-quality-choice.json'
import opponentSearch from '@engine/testing/saved-messages/search-opponent-library.json'
import split from '@engine/testing/saved-messages/split-damage.json'
import trample from '@engine/testing/saved-messages/trample-damage.json'
import orchard from '@engine/testing/saved-messages/unpayable-orchard-cast.json'
import waterbendLands from '@engine/testing/saved-messages/waterbend-only-lands-left.json'
import { openSavedMatch, SavedMatchBoard } from './SavedMessagesStory'
import { BoardStory, FixtureControls } from './BoardStory'
import { blockersBoard } from './prompt-kinds-fixture'

const meta = {
  title: 'Gameplay/Engine prompts',
  id: 'engine-prompts',
  parameters: {
    layout: 'fullscreen',
    controls: { disable: true },
    docs: {
      description: {
        component:
          'The live board at prompts the engine sent, from saved engine messages (docs/saved-engine-messages.md). A press sends its answer, and nothing replies.',
      },
    },
  },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

/** Mounts a fresh board at the saved prompt, since a prompt takes one answer. */
async function openPrompt(mount: (ui: ReactElement) => Promise<unknown>, file: unknown) {
  const match = openSavedMatch(file as SavedMessages)
  await mount(<SavedMatchBoard key={crypto.randomUUID()} match={match} />)
  // The board first shows what led to the prompt, such as an ability joining the stack.
  const element = await waitFor(
    () => {
      const prompt = document.querySelector<HTMLElement>('[data-prompt]')
      if (!prompt) {
        throw new Error('The board shows no prompt')
      }
      return prompt
    },
    { timeout: 10_000 },
  )
  return { ...match, prompt: within(element), element }
}

/**
 * Casts `card` by pressing it in hand and returns the casting sheet the engine's reply opens. The
 * sheet belongs to the pressed card, so a match opened at the prompt draws a plain panel instead.
 */
async function castFromHand(
  mount: (ui: ReactElement) => Promise<unknown>,
  file: unknown,
  card: string,
) {
  const match = openSavedMatch(file as SavedMessages, { beforeReply: true })
  await mount(<SavedMatchBoard key={crypto.randomUUID()} match={match} />)
  const inHand = await waitFor(
    () => {
      const element = document.querySelector<HTMLElement>(
        `[data-zone="hand"][data-owner="self"] [data-card="${card}"]`,
      )
      if (!element) {
        throw new Error(`${card} is not in hand`)
      }
      return element
    },
    { timeout: 10_000 },
  )
  // The keyboard press: the table picks a pointer's card by where it is drawn.
  inHand.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(async () => expect((await match.answers()).length).toBeGreaterThan(0))
  match.reply()
  const element = await waitFor(() => {
    const sheet = document.querySelector<HTMLElement>('dialog[data-prompt="castingOptions"]')
    if (!sheet) {
      throw new Error('The board shows no casting sheet')
    }
    return sheet
  })
  return { ...match, sheet: within(element), element }
}

export const UnavailableCast: Story = {
  play: async ({ mount, canvasElement }) => {
    const match = openSavedMatch(orchard as SavedMessages)
    await mount(<SavedMatchBoard match={match} />)
    const canvas = within(canvasElement)
    const lions = await canvas.findByRole('button', { name: /Savannah Lions/ })
    await expect(lions).not.toHaveAttribute('data-action-types')
    // The press must reach the card: an unavailable spell opens inspection instead of casting.
    lions.click()
    await waitFor(() => expect(canvas.getByRole('dialog')).toHaveTextContent('Savannah Lions'))
    await expect(await match.answers()).toEqual([])
  },
}

export const LostKeywords: Story = {
  play: async ({ mount, canvasElement }) => {
    const match = openSavedMatch(lostKeywords as SavedMessages, {
      beforeReply: (message) => !!message.declareAttackersReq,
    })
    await mount(<SavedMatchBoard match={match} />)
    const canvas = within(canvasElement)
    await waitFor(
      () => expect(canvasElement.querySelector('[data-prompt="attackers"]')).toBeVisible(),
      { timeout: 10_000 },
    )
    const sentry = await canvas.findByRole('button', { name: /Steadfast Sentry.*Vigilance/ })
    sentry.focus()
    await waitFor(() => expect(canvas.getByRole('heading', { name: 'Vigilance' })).toBeVisible())
    const angel = canvas.getByRole('button', { name: /Serra Angel/ })
    const angelId = angel.dataset['id']
    await expect(angel).not.toHaveAccessibleName(/Flying|Vigilance/)
    await expect(angel).not.toHaveAttribute('data-flying')
    angel.focus()
    await canvas.findByRole('complementary', { name: 'Serra Angel inspection' })
    await expect(canvas.queryByRole('heading', { name: /^(Flying|Vigilance)$/ })).toBeNull()
    await userEvent.keyboard('{Enter}')
    await waitFor(async () =>
      expect(
        (await match.answers()).map((answer) => answer.declareAttackersResp?.selectedAttackers),
      ).toMatchObject([[{ attackerInstanceId: Number(angelId) }]]),
    )
    match.reply()
    const returned = await canvas.findByRole(
      'button',
      { name: /Serra Angel.*Flying/ },
      { timeout: 10_000 },
    )
    await expect(returned).toHaveAttribute('data-id', angelId!)
    await expect(returned).toHaveAccessibleName(/Vigilance/)
    await expect(returned).toHaveAttribute('data-flying')
    await expect(returned).toHaveAttribute('data-tapped', 'true')
    const restoredHand = within(canvas.getByRole('region', { name: /^Your hand:/ }))
    await expect(restoredHand.getByRole('button', { name: /Sludge Monster/ })).toBeVisible()
    returned.focus()
    await waitFor(async () => {
      const inspection = within(
        canvas.getByRole('complementary', { name: 'Serra Angel inspection' }),
      )
      await expect(inspection.getByRole('heading', { name: 'Flying' })).toBeVisible()
      await expect(inspection.getByRole('heading', { name: 'Vigilance' })).toBeVisible()
    })
  },
}

export const RingBearerLeaves: Story = {
  play: async ({ mount, canvasElement }) => {
    const match = openSavedMatch(ring as SavedMessages, { beforeReply: true })
    await mount(<SavedMatchBoard match={match} />)
    const canvas = within(canvasElement)
    const emblem = { name: /emblem: The Ring 3\/4/ }
    const bearer = { name: /Ring-bearer/ }
    await expect(await canvas.findByRole('button', bearer)).toHaveAccessibleName(/Llanowar Elves/)
    const pin = await canvas.findByRole('button', emblem)
    const id = pin.getAttribute('data-card-id')
    await userEvent.hover(pin)
    const inspection = await canvas.findByRole('complementary', { name: 'The Ring inspection' })
    await expect(inspection).toHaveTextContent('sacrifices')
    await expect(inspection).not.toHaveTextContent('loses 3 life')
    match.reply()
    await waitFor(() => expect(canvas.queryByRole('button', bearer)).toBeNull())
    await expect(canvas.getByRole('button', emblem)).toHaveAttribute('data-card-id', id!)
  },
}

export const YesOrNo: Story = {
  name: 'Yes or no',
  play: async ({ mount }) => {
    for (const [label, response] of [
      ['+1/+1 counter', OptionResponse.AllowYes],
      ['Servo', OptionResponse.CancelNo],
    ] as const) {
      const { prompt, answers } = await openPrompt(mount, fabricate)
      await userEvent.click(await prompt.findByRole('button', { name: label }))
      await waitFor(async () =>
        expect((await answers()).map((answer) => answer.optionalResp?.response)).toEqual([
          response,
        ]),
      )
    }
  },
}

export const SecondChoice: Story = {
  name: 'Second choice',
  play: async ({ mount }) => {
    const { prompt, answers } = await openPrompt(mount, cardType)
    const land = await prompt.findByRole('button', { name: 'Land' })
    await userEvent.click(land)
    await waitFor(() => expect(land).toHaveAttribute('aria-pressed', 'true'))
    await expect(prompt.getByRole('button', { name: 'Creature' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await userEvent.click(prompt.getByRole('button', { name: /^Confirm/ }))
    const [, secondId] = cardType.messages.at(-1)?.selectNReq?.ids ?? []
    await waitFor(async () =>
      expect((await answers()).map((answer) => answer.selectNResp?.ids)).toEqual([[secondId]]),
    )
  },
}

export const ShortMenaceBlock: Story = {
  name: 'Short menace block',
  play: async ({ mount }) => {
    const short = await openPrompt(mount, menaceOneBlocker)
    await waitFor(() =>
      expect(short.element).toHaveTextContent('Phyrexian Fleshgorger needs more blockers'),
    )
    await expect(short.prompt.getByRole('button', { name: 'Block with 1' })).toBeDisabled()

    const enough = await openPrompt(mount, menaceTwoBlockers)
    await waitFor(() =>
      expect(enough.prompt.getByRole('button', { name: 'Block with 2' })).toBeEnabled(),
    )
    await expect(enough.element).not.toHaveTextContent('needs more blockers')
  },
}

const blockRequests = (menaceTwoBlockers as SavedMessages).messages.filter(
  (message) => message.declareBlockersReq,
)

function BlockingReplies() {
  const [match] = useState(() =>
    openSavedMatch(menaceTwoBlockers as SavedMessages, {
      beforeReply: (message) => message.msgId === blockRequests[0]!.msgId,
    }),
  )
  const [delivered, setDelivered] = useState(0)
  async function deliverReply() {
    const request = blockRequests[delivered]
    const next = blockRequests[delivered + 1]
    const offer = request?.declareBlockersReq?.blockers?.find(
      (blocker) => !blocker.selectedAttackerInstanceIds?.length,
    )
    if (!request || !next || !offer) {
      return
    }
    await waitFor(async () => {
      const answer = (await match.answers())[delivered]
      await expect(answer).toMatchObject({
        respId: request.msgId,
        declareBlockersResp: {
          selectedBlockers: [
            {
              blockerInstanceId: offer.blockerInstanceId,
              selectedAttackerInstanceIds: offer.attackerInstanceIds,
            },
          ],
        },
      })
    })
    match.reply(next.msgId)
    setDelivered(delivered + 1)
  }
  return (
    <SavedMatchBoard
      match={match}
      visitor={() => (
        <FixtureControls>
          <button type="button" onClick={() => void deliverReply()}>
            Deliver block {delivered + 1}
          </button>
        </FixtureControls>
      )}
    />
  )
}

export const BlockingWhileConfirming: Story = {
  render: () => <BlockingReplies />,
}

function BlockDragCorrection() {
  const [board] = useState(blockersBoard)
  const [waiting, setWaiting] = useState(true)
  const [attacker, setAttacker] = useState(0)
  const draft = board.prompt
  if (draft?.kind !== 'blockers') {
    return null
  }
  const view = {
    ...draft,
    waiting,
    awaitingEdit: waiting,
    blockers: draft.blockers.map((row) => ({
      ...row,
      maxAttackers: 1,
      attackers: row.attackers
        .filter((option) => !attacker || option.attackerInstanceId === attacker)
        .map((option) => ({ ...option, selected: option.attackerInstanceId === attacker })),
    })),
  }
  return (
    <BoardStory
      board={{ ...board, prompt: view }}
      onLegalAction={() => {}}
      promptBinding={{
        kind: 'blockers',
        view,
        controls: {
          choose: async (_, id) => {
            // Once the first answer fills this row, the engine stops offering
            // the other attacker.
            setAttacker((confirmed) => confirmed || id)
            return true
          },
          clear: async () => false,
          submit: async () => false,
        },
      }}
      visitor={
        <FixtureControls>
          <button type="button" onClick={() => setWaiting(false)}>
            Finish confirming
          </button>
        </FixtureControls>
      }
    />
  )
}

export const CorrectingPendingBlock: Story = {
  render: () => <BlockDragCorrection />,
}

export const OpenColorChoice: Story = {
  name: 'Open colour choice',
  play: async ({ mount }) => {
    const { prompt, element } = await openPrompt(mount, openColor)
    await prompt.findByRole('button', { name: 'White' })
    await expect(
      [...element.querySelectorAll('[data-choice-id]')].map((choice) => choice.textContent),
    ).toEqual(['White', 'Blue', 'Black', 'Red', 'Green'])
  },
}

export const ColorQuestionInPayment: Story = {
  name: 'Colour question in a payment',
  play: async ({ mount }) => {
    for (const [file, payer, color] of [
      [colorQuestion, 'Mentor of the Meek', 'Blue'],
      [colorQuestionUnpaid, 'Electropotence', 'Red'],
    ] as const) {
      const match = openSavedMatch(file as SavedMessages, {
        beforeReply: (message) => !!message.selectNReq,
      })
      await mount(<SavedMatchBoard key={payer} match={match} />)
      const shown = () => document.querySelector<HTMLElement>('[data-prompt]')
      await waitFor(() => expect(shown()).toHaveTextContent('Fertile Ground'))
      const question = shown()!
      await expect(question).not.toHaveTextContent(payer)
      await userEvent.click(within(question).getByRole('button', { name: color }))
      await userEvent.click(within(question).getByRole('button', { name: /^Confirm/ }))
      await waitFor(async () =>
        expect((await match.answers()).map((answer) => !!answer.selectNResp)).toEqual([true]),
      )
      match.reply()
      if (file === colorQuestionUnpaid) {
        await waitFor(() => expect(shown()).toHaveTextContent('Electropotence'))
        await expect(shown()).not.toHaveTextContent('Fertile Ground')
      } else {
        // The payment is complete, and Mentor of the Meek draws its card.
        await waitFor(() => expect(shown()).toBeNull())
        await within(document.body).findByRole('region', { name: /^Your hand: 1/ })
      }
    }
  },
}

export const ColorlessChoice: Story = {
  name: 'Colorless choice',
  play: async ({ mount }) => {
    const { prompt, answers } = await openPrompt(mount, colorless)
    const choice = await prompt.findByRole('button', { name: 'Colorless' })
    await userEvent.click(choice)
    await waitFor(() => expect(choice).toHaveAttribute('aria-pressed', 'true'))
    await userEvent.click(prompt.getByRole('button', { name: /^Confirm/ }))
    await waitFor(async () =>
      expect((await answers()).map((answer) => answer.selectNResp?.ids)).toEqual([[0]]),
    )
  },
}

export const FailToFind: Story = {
  name: 'Fail to find',
  play: async ({ mount }) => {
    const { prompt, answers } = await openPrompt(mount, search)
    await userEvent.click(await prompt.findByRole('button', { name: 'Fail to find' }))
    // An empty list is left off the wire: the answer is a search response naming no item.
    await waitFor(async () =>
      expect(
        (await answers()).map(
          (answer) => answer.searchResp && (answer.searchResp.itemsFound ?? []),
        ),
      ).toEqual([[]]),
    )
  },
}

/** A pending damage trigger whose decision needs its full effect beside the legal targets. */
export const TriggerTarget: Story = {
  play: async ({ mount }) => {
    const cards = {
      '200008616': {
        ...colorQuestionUnpaid.cards['200008616'],
        imageUrl:
          'https://cards.scryfall.io/normal/front/9/8/9830b9e9-950c-4763-9396-8194d08bf8df.jpg',
      },
      '200010006': {
        ...colorQuestionUnpaid.cards['200010006'],
        imageUrl:
          'https://cards.scryfall.io/normal/front/8/3/83778d03-6196-4994-8f78-4db6cec823fb.jpg',
      },
      '200010671': {
        ...colorQuestionUnpaid.cards['200010671'],
        imageUrl:
          'https://cards.scryfall.io/normal/front/2/e/2e781bfd-f8cb-4d20-b977-4359f3a21311.jpg',
      },
      '200014869': {
        ...colorQuestionUnpaid.cards['200014869'],
        imageUrl:
          'https://cards.scryfall.io/normal/front/1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg',
      },
      '200018010': {
        ...colorQuestionUnpaid.cards['200018010'],
        imageUrl:
          'https://cards.scryfall.io/normal/front/9/7/975459ba-e1c2-4800-a3fa-5c0cf8ce728f.jpg',
      },
    }
    const messages = colorQuestionUnpaid.messages
    const firstTarget = messages.findIndex((message) => message.selectTargetsReq)
    await openPrompt(mount, {
      prompt: 'targets',
      cards,
      messages: messages.slice(0, firstTarget + 1),
    })
  },
}

export const TargetRow: Story = {
  name: 'Target row',
  play: async ({ mount }) => {
    const { prompt, answers } = await openPrompt(mount, graveyardTargets)
    await userEvent.click(await prompt.findByRole('button', { name: 'Sol Ring' }))
    const [, second] = graveyardTargets.messages.at(-1)?.selectTargetsReq?.targets[0]?.targets ?? []
    await waitFor(async () =>
      expect(
        (await answers()).map((answer) =>
          answer.selectTargetsResp?.target?.targets?.map((target) => target.targetInstanceId),
        ),
      ).toEqual([[second?.targetInstanceId]]),
    )
  },
}

export const OrderCards: Story = {
  name: 'Order cards',
  play: async ({ mount }) => {
    const { element } = await openPrompt(mount, order)
    const faces = () => [...element.querySelectorAll<HTMLButtonElement>('button.pick-face')]
    await waitFor(() => expect(faces()).toHaveLength(3))
    const cards = faces()
    const pressed = () => cards.map((card) => card.getAttribute('aria-pressed'))
    await userEvent.click(cards[1]!)
    await waitFor(() => expect(pressed()).toEqual(['false', 'true', 'false']))
    await userEvent.click(cards[1]!)
    await waitFor(() => expect(pressed()).toEqual(['false', 'false', 'false']))
  },
}

export const CounterPayment: Story = {
  name: 'Counter payment',
  play: async ({ mount }) => {
    const { prompt, answers } = await openPrompt(mount, counters)
    const bears = await prompt.findByRole('button', { name: 'Increase Grizzly Bears' })
    const merfolk = prompt.getByRole('button', { name: 'Increase Coral Merfolk' })
    await userEvent.click(merfolk)
    // One of the two is assigned: the Merfolk has given all it has, the Bears have not.
    await waitFor(() => expect(merfolk).toBeDisabled())
    await expect(bears).toBeEnabled()
    await userEvent.click(bears)
    await userEvent.click(prompt.getByRole('button', { name: 'Remove counters' }))
    const sources = counters.messages.at(-1)?.payCostsReq?.effectCostReq?.gatherReq.sources ?? []
    await waitFor(async () =>
      expect(
        (await answers()).map((answer) => answer.effectCostResp?.gatherResp?.gatherings),
      ).toEqual([sources.map(({ sourceId }) => ({ instanceId: sourceId, amount: 1 }))]),
    )
  },
}

export const PaymentWithOnlyLandsLeft: Story = {
  name: 'Payment with only lands left',
  play: async ({ mount }) => {
    const { prompt, answers } = await openPrompt(mount, waterbendLands)
    await expect(await prompt.findByRole('button', { name: 'Done paying' })).toBeEnabled()
    await userEvent.click(prompt.getByRole('button', { name: 'Cancel' }))
    await waitFor(async () =>
      expect((await answers()).map((answer) => answer.type)).toEqual([
        ClientMessageType.CancelActionReq,
      ]),
    )
  },
}

export const PaymentManaPicture: Story = {
  render: () => {
    const [match] = useState(() => {
      const saved = structuredClone(waterbendLands) as unknown as SavedMessages
      const req = saved.messages.at(-1)!.payCostsReq!
      const source = req.paymentActions!.actions![0]!
      const grpId = 200099111
      const abilityGrpId = 300099111
      saved.cards[grpId] = {
        grpId,
        name: 'Sol Ring',
        manaCost: '{1}',
        types: 'Artifact',
        rulesText: '{T}: Add {C}{C}.',
      }
      for (const message of saved.messages) {
        for (const object of message.gameStateMessage?.gameObjects ?? []) {
          if (object.instanceId === source.instanceId) object.grpId = grpId
        }
      }
      req.manaCost![0]!.count = 2
      req.paymentActions!.actions = [
        {
          actionType: ActionType.MakePayment,
          instanceId: source.instanceId,
          grpId,
          abilityGrpId: 384,
          manaPaymentOptions: [{ mana: [{ manaId: 50003, color: ManaColor.Colorless, count: 1 }] }],
        },
        {
          actionType: ActionType.ActivateMana,
          instanceId: source.instanceId,
          grpId,
          abilityGrpId,
          manaPaymentOptions: [{ mana: [{ manaId: 50000, color: ManaColor.Colorless, count: 2 }] }],
        },
      ]
      return openSavedMatch(saved)
    })
    return <SavedMatchBoard match={match} />
  },
}

export const SplitDamage: Story = {
  name: 'Split damage',
  play: async ({ mount }) => {
    const { prompt, answers } = await openPrompt(mount, split)
    const amount = (name: string) =>
      prompt.getByRole('group', { name }).querySelector('strong')?.textContent
    const lions = await prompt.findByRole('button', { name: 'Increase Savannah Lions' })
    await userEvent.click(lions)
    await waitFor(() =>
      expect([amount('Coral Merfolk'), amount('Savannah Lions')]).toEqual(['1', '2']),
    )
    // All three damage is assigned.
    await expect(lions).toBeDisabled()
    await expect(prompt.getByRole('button', { name: 'Increase Coral Merfolk' })).toBeDisabled()
    await userEvent.click(prompt.getByRole('button', { name: 'Confirm split' }))
    await waitFor(async () =>
      expect(
        (await answers()).map((answer) =>
          answer.distributionResp?.distributions?.map((entry) => entry.amount),
        ),
      ).toEqual([[1, 2]]),
    )
  },
}

export const TrampleDamage: Story = {
  name: 'Trample damage',
  play: async ({ mount }) => {
    const { prompt, element } = await openPrompt(mount, trample)
    const assigned = () =>
      [...element.querySelectorAll('[data-assigned-damage]')].map((row) =>
        row.getAttribute('data-assigned-damage'),
      )
    const remove = await prompt.findByRole('button', {
      name: 'Remove 1 damage from Runeclaw Bear',
    })
    remove.focus()
    await expect(
      await within(document.body).findByRole('complementary', { name: 'Runeclaw Bear inspection' }),
    ).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(assigned()).toEqual(['2', '1', '1']))
    await expect(remove).toHaveFocus()
    await expect(prompt.getByRole('button', { name: 'Assign damage' })).toBeDisabled()
  },
}

export const LifeOrDiscardCost: Story = {
  name: 'Life or discard cost',
  play: async ({ mount }) => {
    const offered = lifeCost.messages.at(-1)?.castingTimeOptionsReq?.castingTimeOptionReq[0]
    for (const [label, index] of [
      ['Pay 3 life', 0],
      ['Discard a card', 1],
    ] as const) {
      const { sheet, element, answers } = await castFromHand(mount, lifeCost, 'Bitter Triumph')
      await waitFor(() =>
        expect(element.querySelectorAll('button[data-choice-id]')).toHaveLength(2),
      )
      await userEvent.click(await sheet.findByRole('button', { name: label }))
      await waitFor(async () =>
        expect(
          (await answers()).flatMap(
            (answer) =>
              answer.castingTimeOptionsResp?.castingTimeOptionResp?.selectNResp?.ids ?? [],
          ),
        ).toEqual([offered?.selectNReq?.ids[index]]),
      )
    }
  },
}

export const SearchOpponentLibrary: Story = {
  name: "Search opponent's library",
  play: async ({ mount }) => {
    const request = opponentSearch.messages.at(-1)?.searchReq
    const { prompt, element, answers } = await openPrompt(mount, opponentSearch)
    await expect(
      await prompt.findByRole('heading', {
        name: "Search opponent's library for a creature card",
      }),
    ).toBeVisible()
    const courser = await prompt.findByRole('button', { name: 'Centaur Courser' })
    await expect(courser).toBeEnabled()
    const forests = () => prompt.queryAllByRole('button', { name: /^Forest/ })
    await expect(forests()).toHaveLength(0)
    await userEvent.click(prompt.getByRole('button', { name: 'Show all' }))
    await waitFor(() => expect(forests()).toHaveLength(4))
    for (const forest of forests()) {
      await expect(forest).toBeDisabled()
    }
    // Only the chooser's own library holds Islands.
    await expect(within(element).queryByRole('button', { name: /^Island/ })).toBeNull()
    await userEvent.click(courser)
    await userEvent.click(prompt.getByRole('button', { name: /^Confirm/ }))
    await waitFor(async () =>
      expect((await answers()).flatMap((answer) => answer.searchResp?.itemsFound ?? [])).toEqual([
        request?.itemsSought?.[0],
      ]),
    )
  },
}

export const PayManaOrLife: Story = {
  name: 'Pay mana or life',
  play: async ({ mount }) => {
    for (const [label, color] of [
      ['Pay 2 life', ManaColor.Phyrexian],
      ['White', ManaColor.White],
    ] as const) {
      const { sheet, answers } = await castFromHand(mount, manaChoice, "Apostle's Blessing")
      await expect(await sheet.findByRole('button', { name: 'Pay 2 life' })).toBeVisible()
      await expect(sheet.getByRole('button', { name: 'White' })).toBeVisible()
      await expect(sheet.queryByRole('button', { name: /Phyrexian/ })).toBeNull()
      await userEvent.click(sheet.getByRole('button', { name: label }))
      await userEvent.click(await sheet.findByRole('button', { name: 'Submit mana choices' }))
      await waitFor(async () =>
        expect(
          (await answers()).flatMap(
            (answer) =>
              answer.castingTimeOptionsResp?.castingTimeOptionResps?.map(
                (response) => response.selectManaTypeResp?.manaColor,
              ) ?? [],
          ),
        ).toEqual([color]),
      )
    }
  },
}

export const ProtectionQuality: Story = {
  name: 'Protection from artifacts or a colour',
  play: async ({ mount }) => {
    // The engine numbers its list from 1: white, blue, black, red, green, Artifact.
    for (const [label, id] of [
      ['Artifact', 6],
      ['red', 4],
    ] as const) {
      const { prompt, answers } = await openPrompt(mount, qualityChoice)
      await expect(await prompt.findByRole('button', { name: 'Artifact' })).toBeVisible()
      await expect(prompt.getByRole('button', { name: 'red' })).toBeVisible()
      await userEvent.click(prompt.getByRole('button', { name: label }))
      await userEvent.click(await prompt.findByRole('button', { name: /^Confirm/ }))
      await waitFor(async () =>
        expect((await answers()).map((answer) => answer.selectNResp?.ids)).toEqual([[id]]),
      )
    }
  },
}

export const ProtectedCreatureIsNotATarget: Story = {
  name: 'Protected creature is not a target',
  play: async ({ mount }) => {
    // Grizzly Bears gained protection from the source now choosing its target.
    for (const file of [fromArtifacts, fromRed]) {
      const { prompt, answers } = await openPrompt(mount, file)
      const courser = await prompt.findByRole('button', { name: /Centaur Courser/ })
      await expect(courser).toBeEnabled()
      await expect(courser).toHaveAttribute('aria-pressed', 'false')
      // On the board a legal target takes a pressed state; the protected creature has none.
      await expect(prompt.getByRole('button', { name: /^Grizzly Bears/ })).not.toHaveAttribute(
        'aria-pressed',
      )
      courser.focus()
      await userEvent.keyboard('{Enter}')
      await waitFor(async () =>
        expect(
          (await answers()).flatMap(
            (answer) =>
              answer.selectTargetsResp?.target?.targets?.map((target) => target.targetInstanceId) ??
              [],
          ),
        ).toHaveLength(1),
      )
    }
  },
}
