import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useRef } from 'react'
import { installCardIndexForTest, loadedCardIndex } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import type { DecklistChecker } from '@shared/cards/parse-decklist'
import { ImportDeck } from './ImportDeck'

const checked = {
  mainboard: [{ name: 'Forest', quantity: 60 }],
  sideboard: [],
  commandZone: [],
  errors: [],
}
const index = testCardIndex([{ grpId: 1, name: 'Forest', types: 'Basic Land' }])

function Import({ checker }: { checker: DecklistChecker }) {
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button type="button" ref={anchor}>
        Import deck
      </button>
      <ImportDeck
        anchor={anchor}
        initial=""
        back="Play"
        source="setup"
        checker={checker}
        onPlay={fn()}
      />
    </>
  )
}

export default {
  title: 'Decks/Import deck',
  parameters: { layout: 'fullscreen' },
} satisfies Meta

export const Retry: StoryObj = {
  beforeEach: () => {
    const previous = loadedCardIndex()
    installCardIndexForTest(index)
    return () => installCardIndexForTest(previous)
  },
  loaders: [
    async () => {
      const reply = Promise.withResolvers<unknown>()
      const checker = fn<DecklistChecker>()
        .mockReturnValueOnce(reply.promise)
        .mockResolvedValue(checked)
      return { reply, checker }
    },
  ],
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement, loaded }) => {
    const page = within(canvasElement.ownerDocument.body)
    const { reply, checker } = loaded
    const field = await page.findByRole('textbox', { name: 'Paste your deck list' })
    await userEvent.type(field, '60 Forest')

    // Dispatch in one turn: the second event must not depend on React painting the busy state.
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...modifier }),
      )
    }
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '60 Mountain')
    field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))

    await waitFor(() => expect(checker).toHaveBeenCalled())
    await expect(checker).toHaveBeenCalledTimes(1)
    await expect(checker).toHaveBeenCalledWith('60 Forest', undefined, true)
    await expect(field).toHaveValue('60 Forest')
    await expect(page.getByRole('button', { name: 'Opening…' })).toBeDisabled()

    reply.reject(new Error('Check interrupted'))
    await expect(await page.findByRole('alert')).toHaveTextContent('Could not check this decklist')
    await userEvent.click(page.getByRole('button', { name: /^Open$/ }))
    await expect(await page.findByRole('region', { name: /^Imported deck$/ })).toBeVisible()
    await expect(
      checker.mock.calls.filter(([, , importing]: Parameters<DecklistChecker>) => importing),
    ).toEqual([
      ['60 Forest', undefined, true],
      ['60 Forest', undefined, true],
    ])
  },
}

export const LinkRefusal: StoryObj = {
  beforeEach: Retry.beforeEach,
  loaders: [async () => ({ checker: fn<DecklistChecker>().mockResolvedValue(checked) })],
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement, loaded }) => {
    const page = within(canvasElement.ownerDocument.body)
    const field = (await page.findByRole('textbox', {
      name: 'Paste your deck list',
    })) as HTMLTextAreaElement
    const paste = (text: string) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
    }
    paste('https://moxfield.com/decks/example')
    await expect(await page.findByRole('alert')).toHaveTextContent(
      'Moxfield’s terms don’t allow link imports. Paste the list as text.',
    )
    await expect(field).toHaveFocus()
    await expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(
      'https://moxfield.com/decks/example',
    )
    await expect(loaded['checker']).not.toHaveBeenCalled()
    paste('60 Forest')
    await expect(await page.findByRole('region', { name: /^Imported deck$/ })).toBeVisible()
  },
}
