import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { installCardIndexForTest } from './card-index'
import { testCardIndex } from './card-index-test-fixtures'
import { DeckImportDialog } from './DeckImportDialog'
import type { DecklistChecker } from './parse-decklist'

const commanders = [
  { name: 'Akroma, Angel of Fury', quantity: 1 },
  { name: 'Rograkh, Son of Rohgahh', quantity: 1 },
]

/** Reads the list without complaint, then refuses it as the engine refuses an illegal deck. */
function refusing(error: string): DecklistChecker {
  return async (_text, _gameType, isImport) => ({
    mainboard: [{ name: 'Plains', quantity: 98 }],
    sideboard: [],
    commandZone: commanders,
    errors: isImport ? [] : [error],
  })
}

const meta = {
  title: 'Decks/Import dialog',
  id: 'decks-import-dialog',
  component: DeckImportDialog,
  args: {
    format: 'Commander',
    destination: 'editor',
    source: 'decks',
    onClose: fn(),
    onImport: fn(),
  },
  beforeEach: () => {
    installCardIndexForTest(
      testCardIndex(
        ['Plains', ...commanders.map((card) => card.name)].map((name, i) => ({
          grpId: i + 1,
          name,
          canBeCommander: name !== 'Plains',
        })),
      ),
    )
    return () => installCardIndexForTest(null)
  },
} satisfies Meta<typeof DeckImportDialog>

export default meta
type Story = StoryObj<typeof meta>

const refused = (error: string): Story => ({
  args: { checker: refusing(error) },
  play: async ({ args }) => {
    const body = within(document.body)
    await userEvent.type(await body.findByRole('textbox', { name: 'Deck list' }), '98 Plains')
    await userEvent.click(body.getByRole('button', { name: 'Check deck' }))
    await userEvent.click(await body.findByRole('button', { name: 'Open in Editor' }))
    await expect(await body.findByRole('alert')).toHaveTextContent(error)
    await expect(args.onImport).not.toHaveBeenCalled()
  },
})

export const IllegalPartnership: Story = {
  ...refused('Deck has an illegal commander partnership'),
  name: 'Illegal commander partnership',
}

export const OutsideColorIdentity: Story = {
  ...refused("Cards outside the commander's color identity: Plains"),
  name: 'Outside the color identity',
}

/** A plain export: no commander heading, the commander first and the rest alphabetical. */
export const FirstLineCommander: Story = {
  name: 'Commander preselected from the first line',
  args: {
    checker: async () => ({
      mainboard: [
        { name: 'Rograkh, Son of Rohgahh', quantity: 1 },
        { name: 'Akroma, Angel of Fury', quantity: 1 },
        // 99 cards, so only the dialog's Commander format makes the offer.
        { name: 'Plains', quantity: 97 },
      ],
      sideboard: [],
      commandZone: [],
      errors: [],
    }),
  },
  play: async () => {
    const body = within(document.body)
    await userEvent.type(
      await body.findByRole('textbox', { name: 'Deck list' }),
      '1 Rograkh, Son of Rohgahh\n1 Akroma, Angel of Fury\n97 Plains',
    )
    await userEvent.click(body.getByRole('button', { name: 'Check deck' }))
    await expect(await body.findByRole('combobox', { name: /Choose commander/ })).toHaveValue('0')
  },
}
