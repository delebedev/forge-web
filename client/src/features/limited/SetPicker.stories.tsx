import '@shell/public-theme.css'
import { useBoosterLineup } from './use-booster-lineup'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { LimitedStoryFrame, limitedSets } from './Limited.stories.fixtures'
import { SetPicker } from './SetPicker'

const meta = {
  title: 'Gameplay/Draft/Set selection',
  id: 'gameplay-draft-set-selection',
  component: SetPicker,
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  args: {
    sets: limitedSets,
    selectedCode: 'FDN',
    onSelect: fn(),
  },
  render: (args) => (
    <LimitedStoryFrame>
      <div style={{ width: 760, maxWidth: '100%', margin: '0 auto' }}>
        <SetPicker {...args} />
      </div>
    </LimitedStoryFrame>
  ),
} satisfies Meta<typeof SetPicker>

export default meta
type Story = StoryObj<typeof meta>

export const BrowseSets: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Change set' }))
    const dialog = within(
      within(canvasElement.ownerDocument.body).getByRole('dialog', { name: 'Choose a set' }),
    )
    await userEvent.type(dialog.getByRole('textbox', { name: 'Search sets' }), 'Tarkir')
    const tarkir = dialog.getByRole('button', { name: /Tarkir: Dragonstorm/ })
    await expect(tarkir).toBeVisible()
    await userEvent.click(tarkir)
    await expect(args.onSelect).toHaveBeenCalledWith('TDM')
  },
}

function DraftLineup({ saved = false }: { saved?: boolean }) {
  const { packSets, chooseSet } = useBoosterLineup(saved ? ['FDN', 'TDM', 'DSK'] : 'FDN')
  return (
    <LimitedStoryFrame>
      <SetPicker
        sets={limitedSets}
        selectedCode={packSets[0]}
        draftPacks={packSets}
        onSelect={chooseSet}
      />
    </LimitedStoryFrame>
  )
}

export const MixedPacks: Story = {
  render: () => <DraftLineup />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    const click = async (name: string | RegExp) =>
      userEvent.click(await page.findByRole('button', { name }))
    await click('Customize packs')
    await click(/Pack B/)
    await click(/Tarkir: Dragonstorm/)
    await click(/Pack A/)
    await click(/Duskmourn: House of Horror/)
    await expect(canvas.getByRole('button', { name: /Pack B/ })).toHaveTextContent('Tarkir')
    await expect(canvas.getByRole('button', { name: /Pack C/ })).toHaveTextContent('Duskmourn')
    await click('Use one set')
    await click('Customize packs')
    await expect(canvas.getByRole('button', { name: /Pack B/ })).toHaveTextContent('Duskmourn')
  },
}

export const SavedMixedPacks: Story = {
  render: () => <DraftLineup saved />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('button', { name: /Pack A/ }))
    const dialog = within(await page.findByRole('dialog'))
    await userEvent.click(dialog.getByRole('button', { name: /Tarkir: Dragonstorm/ }))
    await expect(canvas.getByRole('button', { name: /Pack A/ })).toHaveTextContent('Tarkir')
    await expect(canvas.getByRole('button', { name: /Pack B/ })).toHaveTextContent('Tarkir')
    await expect(canvas.getByRole('button', { name: /Pack C/ })).toHaveTextContent('Duskmourn')
  },
}
