import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { CardPiles } from './CardPiles'
import { manaValuePiles } from './deck-builder'

const card = (name: string, manaCost: string | null, typeLine: string, quantity = 1) => ({
  grpId: null,
  name,
  manaCost,
  typeLine,
  quantity,
  rarity: null,
  colors: [],
  setCode: null,
  collectorNumber: null,
})

const piles = manaValuePiles([
  card('Sol Ring', '{1}', 'Artifact'),
  card("An Offer You Can't Refuse", '{U}', 'Instant'),
  card('Agent Bishop, Man in Black', '{2}{W}{B}', 'Legendary Creature — Human'),
  card('Rikku, Resourceful Guardian', '{1}{G}{W}{U}', 'Legendary Creature — Human'),
  card("Dragon's Approach", '{2}{R}{R}', 'Sorcery', 22),
  card('Command Tower', null, 'Land'),
  card('Snow-Covered Forest', null, 'Basic Snow Land — Forest', 3),
  card('Swamp', null, 'Basic Land — Swamp', 11),
])

export default {
  title: 'Cards/Card piles',
  component: CardPiles,
  render: () => (
    <div className="public-theme" style={{ display: 'flex', gap: 9, padding: 24, width: 440 }}>
      <CardPiles piles={piles} />
    </div>
  ),
} satisfies Meta<typeof CardPiles>

/** Each pile shows its last card whole and the names of the others, with the count of copies. */
export const Deck: StoryObj<typeof CardPiles> = {
  play: async ({ canvasElement }) => {
    const lands = within(within(canvasElement).getByRole('region', { name: 'Lands' }))
    await expect(lands.getByText('15')).toBeVisible()
    const row = lands.getByText('Snow-Covered Forest').closest('li')!
    await userEvent.hover(row)
    await waitFor(() => expect(screen.getAllByText('Snow-Covered Forest')).toHaveLength(2))
    await userEvent.unhover(row)
    await waitFor(() => expect(screen.getAllByText('Snow-Covered Forest')).toHaveLength(1))
  },
}
