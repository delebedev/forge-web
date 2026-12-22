import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactElement } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { OptionResponse } from '@engine/generated/gre'
import type { SavedMessages } from '@engine/testing/saved-messages'
import cardType from '@engine/testing/saved-messages/choose-card-type.json'
import fabricate from '@engine/testing/saved-messages/fabricate-counter-or-servo.json'
import menaceOneBlocker from '@engine/testing/saved-messages/menace-one-blocker.json'
import menaceTwoBlockers from '@engine/testing/saved-messages/menace-two-blockers.json'
import { openSavedMatch, SavedMatchBoard } from './SavedMessagesStory'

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
    await expect(short.prompt.getByRole('button', { name: 'Confirm' })).toBeDisabled()

    const enough = await openPrompt(mount, menaceTwoBlockers)
    await waitFor(() =>
      expect(enough.prompt.getByRole('button', { name: 'Confirm' })).toBeEnabled(),
    )
    await expect(enough.element).not.toHaveTextContent('needs more blockers')
  },
}
