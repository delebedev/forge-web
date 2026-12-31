import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, type Mock, userEvent, waitFor, within } from 'storybook/test'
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
const index = testCardIndex([
  { grpId: 1, name: 'Forest', types: 'Basic Land' },
  { grpId: 2, name: 'Krenko, Mob Boss', types: 'Legendary Creature', canBeCommander: true },
])

function Import({ checker, report = fn() }: { checker: DecklistChecker; report?: Mock }) {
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
        report={report}
        onPlay={fn()}
      />
    </>
  )
}

export default {
  title: 'Decks/Import deck',
  parameters: { layout: 'fullscreen' },
} satisfies Meta

/** The page leaves a list with comments to the engine. */
const COMMENTED_LIST = '60 Forest # basics'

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
    await userEvent.type(field, COMMENTED_LIST)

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
    await expect(checker).toHaveBeenCalledWith(COMMENTED_LIST, undefined, true)
    await expect(field).toHaveValue(COMMENTED_LIST)
    await expect(page.getByRole('button', { name: 'Opening…' })).toBeDisabled()

    reply.reject(new Error('Check interrupted'))
    await expect(await page.findByRole('alert')).toHaveTextContent('Could not check this decklist')
    await userEvent.click(page.getByRole('button', { name: /^Open$/ }))
    await expect(await page.findByRole('region', { name: /^Imported deck$/ })).toBeVisible()
    await expect(
      checker.mock.calls.filter(([, , importing]: Parameters<DecklistChecker>) => importing),
    ).toEqual([
      [COMMENTED_LIST, undefined, true],
      [COMMENTED_LIST, undefined, true],
    ])
  },
}

export const LinkRefusal: StoryObj = {
  beforeEach: Retry.beforeEach,
  loaders: [
    async () => ({
      checker: fn<DecklistChecker>().mockResolvedValue(checked),
      report: fn(),
    }),
  ],
  render: (_, { loaded }) => <Import checker={loaded['checker']} report={loaded['report']} />,
  play: async ({ canvasElement, loaded }) => {
    const page = within(canvasElement.ownerDocument.body)
    const umami = window.umami
    const track = fn()
    window.umami = { track, identify: fn() }
    try {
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
      await expect(track).toHaveBeenCalledWith(
        'deck-link-pasted',
        expect.objectContaining({ source: 'setup', link_host: 'moxfield' }),
      )
      await expect(field).toHaveFocus()
      await expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(
        'https://moxfield.com/decks/example',
      )
      paste('https://www.lists.example/decks/example?view=private')
      const alert = page.getByRole('alert')
      await waitFor(() =>
        expect(alert).toHaveTextContent(
          'lists.example links aren’t supported. Paste the list as text.',
        ),
      )
      await expect(alert).toHaveClass('rr-mask')
      await expect(loaded['checker']).not.toHaveBeenCalled()
      await expect(track).not.toHaveBeenCalledWith('deck-import-rejected', expect.anything())
      paste('60 Forest')
      await expect(await page.findByRole('region', { name: /^Imported deck$/ })).toBeVisible()
      await expect(loaded['report'].mock.calls).toEqual([['link'], ['link'], ['opened']])
    } finally {
      window.umami = umami
    }
  },
}

export const CancelPending: StoryObj = {
  beforeEach: Retry.beforeEach,
  loaders: [
    async () => {
      const reply = Promise.withResolvers<unknown>()
      return { reply, checker: fn<DecklistChecker>().mockReturnValue(reply.promise) }
    },
  ],
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement, loaded }) => {
    const page = within(canvasElement.ownerDocument.body)
    const { reply, checker } = loaded
    const back = history.back
    const umami = window.umami
    const track = fn()
    const navigate = fn(() => reply.reject(new Error('Check interrupted before navigation')))
    history.back = navigate
    window.umami = { track, identify: fn() }
    try {
      const field = await page.findByRole('textbox', { name: 'Paste your deck list' })
      await userEvent.type(field, COMMENTED_LIST)
      await userEvent.click(page.getByRole('button', { name: 'Open' }))
      await waitFor(() => expect(checker).toHaveBeenCalledTimes(1))
      // The check settles in the gap between the Cancel click and the future popstate.
      await userEvent.click(page.getByRole('button', { name: 'Cancel' }))
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      await expect(navigate).toHaveBeenCalledTimes(1)
      await expect(track).not.toHaveBeenCalled()
      await expect(page.queryByRole('alert')).not.toBeInTheDocument()
    } finally {
      history.back = back
      window.umami = umami
    }
  },
}

export const PartialRecovery: StoryObj = {
  beforeEach: Retry.beforeEach,
  loaders: [
    async () => ({
      checker: fn<DecklistChecker>()
        .mockResolvedValueOnce({
          ...checked,
          mainboard: [],
          errors: ['Card not found: Forestt', 'Unrecognized line: RejectedRowMarker example'],
        })
        .mockResolvedValue(checked),
    }),
  ],
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const field = await page.findByRole('textbox', { name: 'Paste your deck list' })
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '60 Forestt\nRejectedRowMarker example')
    field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
    const drop = await page.findByRole('button', { name: 'Leave out RejectedRowMarker example' })
    await expect(drop).not.toHaveAttribute('aria-label')
    await expect(drop.closest('.rr-block')).not.toBeNull()
    const original = await page.findByText('You had “Forestt”')
    await expect(original).toBeVisible()
    await expect(original).toHaveClass('rr-block')
    await expect(
      page.getByRole('button', { name: /RejectedRowMarker example Press to find it/ }),
    ).toBeVisible()
  },
}

const paste = (field: HTMLElement, text: string) => {
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', text)
  field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
}

/** Its commander is also in the deck, and the Forests are outside its colors. */
export const IllegalCommanderDeck: StoryObj = {
  beforeEach: Retry.beforeEach,
  loaders: [
    async () => {
      const deck = {
        ...checked,
        mainboard: [
          { name: 'Krenko, Mob Boss', quantity: 1 },
          { name: 'Forest', quantity: 98 },
        ],
        commandZone: [{ name: 'Krenko, Mob Boss', quantity: 1 }],
      }
      const colors = "Commander deck has cards outside its commanders' color identity: Forest."
      const copies = 'Krenko, Mob Boss allows at most 1 copy across the main deck and sideboard.'
      return {
        checker: fn<DecklistChecker>((_text, _gameType, importing) =>
          Promise.resolve({ ...deck, errors: importing ? [colors] : [colors, copies] }),
        ),
      }
    },
  ],
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const umami = window.umami
    const track = fn()
    window.umami = { track, identify: fn() }
    try {
      const field = await page.findByRole('textbox', { name: 'Paste your deck list' })
      paste(field, 'Commander\n1 Krenko, Mob Boss\n\nDeck\n1 Krenko, Mob Boss\n98 Forest')
      await expect(await page.findByRole('region', { name: /^Krenko/ })).toBeVisible()
      await expect(track).toHaveBeenCalledWith(
        'deck-paste',
        expect.objectContaining({ reader: 'page', format: 'arena' }),
      )
      await expect(track).not.toHaveBeenCalledWith('deck-import-rejected', expect.anything())
      await waitFor(() =>
        expect(page.getAllByRole('button', { name: 'Take out Krenko, Mob Boss' })).toHaveLength(1),
      )
      await expect(page.getByRole('button', { name: 'Take out Forest, 98 copies' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled()
    } finally {
      window.umami = umami
    }
  },
}

const OFF_COLOR = ['Shock', 'Duress', 'Opt', 'Disenchant']

/** Colors found for one commander say nothing about two; other errors stay until the next answer. */
export const SecondCommander: StoryObj = {
  beforeEach: () => {
    const previous = loadedCardIndex()
    const leader = { types: 'Legendary Creature', canBeCommander: true, rulesText: 'Partner' }
    installCardIndexForTest(
      testCardIndex([
        { grpId: 1, name: 'Forest', types: 'Basic Land' },
        { grpId: 2, name: 'Thrasios', ...leader },
        { grpId: 3, name: 'Tymna', ...leader },
        ...OFF_COLOR.map((name, row) => ({ grpId: 4 + row, name, types: 'Instant' })),
      ]),
    )
    return () => installCardIndexForTest(previous)
  },
  loaders: [
    async () => {
      const replies = [1, 2].map(() => Promise.withResolvers<unknown>())
      const checker = fn<DecklistChecker>()
      replies.forEach((reply) => checker.mockReturnValueOnce(reply.promise))
      return { replies, checker }
    },
  ],
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement, loaded }) => {
    const page = within(canvasElement.ownerDocument.body)
    const { replies, checker } = loaded
    paste(
      await page.findByRole('textbox', { name: 'Paste your deck list' }),
      `Commander\n1 Thrasios\n\nDeck\n1 Tymna\n${OFF_COLOR.map((name) => `1 ${name}`).join('\n')}\n94 Forest`,
    )
    await waitFor(() => expect(checker).toHaveBeenCalledTimes(1))
    replies[0].resolve({
      ...checked,
      errors: [
        `Commander deck has cards outside its commanders' color identity: ${OFF_COLOR.join(', ')}.`,
        'Forest is not legal in this format.',
      ],
    })
    await expect(await page.findByText('4 cards are outside Thrasios’s colors.')).toBeVisible()
    await expect(page.getByText('Forest is not legal in this format.')).toBeVisible()

    await userEvent.click(page.getByRole('button', { name: 'Choose Tymna' }))
    await waitFor(() => expect(checker).toHaveBeenCalledTimes(2))
    await expect(page.queryByText(/outside .* colors/)).not.toBeInTheDocument()
    await expect(page.getByText('Forest is not legal in this format.')).toBeVisible()
    await expect(page.getByText('100/100')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled()

    replies[1].resolve(checked)
    await waitFor(() => expect(page.getByRole('button', { name: 'Play' })).toBeEnabled())
    await expect(page.queryByText('Forest is not legal in this format.')).not.toBeInTheDocument()
  },
}

const lateReply = {
  beforeEach: Retry.beforeEach,
  loaders: [
    async () => {
      const reply = Promise.withResolvers<unknown>()
      return { reply, checker: fn<DecklistChecker>().mockReturnValue(reply.promise) }
    },
  ],
} satisfies StoryObj

/** The deck is refused after the player's first press on it, which must not move the cards. */
async function refuseAfterPressing(
  name: RegExp,
  { canvasElement, loaded }: { canvasElement: HTMLElement; loaded: Record<string, any> },
) {
  const page = within(canvasElement.ownerDocument.body)
  paste(await page.findByRole('textbox', { name: 'Paste your deck list' }), 'Deck\n60 Forest')
  await userEvent.click(await page.findByRole('button', { name }))
  await userEvent.click(page.getByRole('button', { name: 'Play' }))
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled()
  await waitFor(() => expect(loaded['checker']).toHaveBeenCalled())
  loaded['reply'].resolve({ ...checked, errors: ['Forest is not legal in this format.'] })
  await expect(await page.findByRole('button', { name: 'Fix 1' })).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(await page.findByRole('button', { name: 'Play' })).toBeDisabled()
}

export const LateRefusal: StoryObj = {
  ...lateReply,
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: (context) => refuseAfterPressing(/^Forest/, context),
}

export const LateRefusalAfterSort: StoryObj = {
  ...lateReply,
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: (context) => refuseAfterPressing(/^Type$/, context),
}

const mysterySideboard = {
  beforeEach: Retry.beforeEach,
  loaders: [
    async () => ({
      checker: fn<DecklistChecker>((text, _gameType, importing) =>
        Promise.resolve(
          importing && text.includes('Mystery')
            ? {
                ...checked,
                mainboard: [],
                errors: ['Card not found: Mystery Name'],
                partial: [
                  { name: 'Forest', quantity: 60, section: 'main', resolved: true },
                  { name: 'Mystery Name', quantity: 2, section: 'sideboard', resolved: false },
                ],
              }
            : checked,
        ),
      ),
    }),
  ],
} satisfies StoryObj

/** The card found for an unknown sideboard name goes to the sideboard, all copies of it. */
export const FoundSideboardName: StoryObj = {
  ...mysterySideboard,
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    paste(
      await page.findByRole('textbox', { name: 'Paste your deck list' }),
      'Deck\n60 Forest\n\nSideboard\n2 Mystery Name',
    )
    await userEvent.click(await page.findByRole('button', { name: /Mystery Name.*Press to find/ }))
    const search = page.getByRole('textbox', { name: 'Card name' })
    await userEvent.clear(search)
    await userEvent.type(search, 'Krenko')
    await userEvent.click(await page.findByRole('button', { name: 'Add Krenko, Mob Boss' }))
    await expect(await page.findByRole('heading', { name: 'Sideboard 2' })).toBeVisible()
    await expect(
      page.queryByRole('button', { name: 'Take out Krenko, Mob Boss' }),
    ).not.toBeInTheDocument()
  },
}

/** An unknown sideboard name is settled under Not found only, and its cross ends the search for it. */
export const UnknownSideboardName: StoryObj = {
  ...mysterySideboard,
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    paste(
      await page.findByRole('textbox', { name: 'Paste your deck list' }),
      'Deck\n60 Forest\n\nSideboard\n2 Mystery Name',
    )
    await userEvent.click(await page.findByRole('button', { name: /Mystery Name.*Press to find/ }))
    await expect(page.queryByRole('button', { name: 'Add Mystery Name' })).not.toBeInTheDocument()
    const search = page.getByRole('textbox', { name: 'Card name' })
    await userEvent.clear(search)
    await userEvent.click(await page.findByRole('button', { name: 'Leave out Mystery Name' }))
    await userEvent.type(search, 'Krenko')
    await userEvent.click(await page.findByRole('button', { name: 'Add Krenko, Mob Boss' }))
    await expect(
      await page.findByRole('button', { name: 'Take out Krenko, Mob Boss' }),
    ).toBeVisible()
  },
}

/** The engine can't be reached: the deck opens all the same, and Play waits for a check that works. */
export const CheckUnavailable: StoryObj = {
  beforeEach: Retry.beforeEach,
  loaders: [
    async () => ({
      checker: fn<DecklistChecker>()
        .mockRejectedValueOnce(new Error('Offline'))
        .mockResolvedValue(checked),
    }),
  ],
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement, loaded }) => {
    const page = within(canvasElement.ownerDocument.body)
    paste(await page.findByRole('textbox', { name: 'Paste your deck list' }), '60 Forest')
    await expect(await page.findByRole('region', { name: /^Imported deck$/ })).toBeVisible()
    await expect(await page.findByRole('alert')).toHaveTextContent(
      /^Could not check this deck\. Try againIf this browser keeps failing, update it/,
    )
    await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled()
    const lands = page.getByRole('heading', { name: /^Lands/ })
    const { top } = lands.getBoundingClientRect()
    await userEvent.click(page.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(page.getByRole('button', { name: 'Play' })).toBeEnabled())
    await expect(page.queryByRole('alert')).not.toBeInTheDocument()
    await expect(lands.getBoundingClientRect().top).toBe(top)
    await waitFor(() => expect(loaded['checker']).toHaveBeenCalledTimes(2))
  },
}

/** A list without a blank line after its commander puts every card in the command zone. */
export const OnlyCommandZone: StoryObj = {
  beforeEach: Retry.beforeEach,
  loaders: [
    async () => ({
      checker: fn<DecklistChecker>().mockResolvedValue({
        ...checked,
        mainboard: [],
        commandZone: [
          { name: 'Krenko, Mob Boss', quantity: 1 },
          { name: 'Forest', quantity: 99 },
        ],
        errors: ['Forest must have exactly one copy in the command zone.'],
      }),
    }),
  ],
  render: (_, { loaded }) => <Import checker={loaded['checker']} />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const field = await page.findByRole('textbox', { name: 'Paste your deck list' })
    paste(field, 'Commander\n1 Krenko, Mob Boss\n99 Forest')
    await expect(
      await page.findByText('Forest must have exactly one copy in the command zone.'),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled()
  },
}
