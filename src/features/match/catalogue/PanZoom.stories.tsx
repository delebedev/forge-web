import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import '@shell/public-theme.css'
import { PanZoomSurface } from '../board/PanZoomSurface'
import styles from './PanZoomStory.module.css'

/** Proposed logical battlefield for a 390 x 844 phone in portrait. */
const CANVAS = { width: 520, height: 560 }

const LANES = [
  { label: 'Opponent lands', cards: ['Forest', 'Forest', 'Mountain', 'Mountain'] },
  { label: 'Opponent creatures', cards: ['Questing Beast', 'Llanowar Elves', 'Goblin Guide'] },
  { label: 'Your creatures', cards: ['Serra Angel', 'Grizzly Bears', 'Savannah Lions', 'Ox'] },
  { label: 'Your lands', cards: ['Plains', 'Plains', 'Island', 'Island'] },
]

function PanZoomStory({
  enabled,
  onCardClick,
}: {
  enabled: boolean
  onCardClick: (name: string) => void
}) {
  return (
    <div className={styles.phone}>
      <div className={styles.hud}>Opponent plate</div>
      <PanZoomSurface
        contentWidth={CANVAS.width}
        contentHeight={CANVAS.height}
        enabled={enabled}
        label="Battlefield"
      >
        <div className={styles.canvas}>
          {LANES.map((lane) => (
            <section key={lane.label} className={styles.lane} aria-label={lane.label}>
              {lane.cards.map((name, slot) => (
                <button
                  key={`${name}-${slot}`}
                  type="button"
                  className={styles.card}
                  onClick={() => onCardClick(name)}
                >
                  {name}
                </button>
              ))}
            </section>
          ))}
        </div>
      </PanZoomSurface>
      <div className={styles.hud}>Hand and actions</div>
    </div>
  )
}

const meta = {
  title: 'Gameplay/Board/Pan and zoom',
  id: 'board-pan-zoom',
  component: PanZoomStory,
  parameters: {
    layout: 'fullscreen',
    modes: { phonePortrait: { viewport: { width: 390, height: 844 } } },
  },
  args: { enabled: true, onCardClick: fn() },
  argTypes: { onCardClick: { table: { disable: true } } },
} satisfies Meta<typeof PanZoomStory>

export default meta
type Story = StoryObj<typeof meta>

function transformOf(surface: HTMLElement): string {
  return surface.firstElementChild instanceof HTMLElement
    ? surface.firstElementChild.style.transform
    : ''
}

function centreOf(element: Element): { clientX: number; clientY: number } {
  const rect = element.getBoundingClientRect()
  return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }
}

export const PhonePortrait: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    const surface = canvas.getByRole('group', { name: 'Battlefield' })
    const bears = canvas.getByRole('button', { name: 'Grizzly Bears' })
    const fitted = transformOf(surface)

    // A tap on a card reaches the card.
    await userEvent.click(bears)
    await expect(args.onCardClick).toHaveBeenCalledWith('Grizzly Bears')

    // A press that travels past the slop is a drag: the click it ends in is swallowed.
    // The document listener proves the browser did dispatch that click.
    let dispatched = 0
    const count = () => (dispatched += 1)
    document.addEventListener('click', count, true)
    const from = centreOf(bears)
    const to = { clientX: from.clientX + 40, clientY: from.clientY }
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: bears, coords: from },
      { target: bears, coords: { clientX: from.clientX + 4, clientY: from.clientY } },
      { target: bears, coords: to },
      { keys: '[/MouseLeft]', target: bears, coords: to },
    ])
    document.removeEventListener('click', count, true)
    await expect(dispatched).toBe(1)
    await expect(args.onCardClick).toHaveBeenCalledTimes(1)

    // Keyboard zoom on the focused surface; the fit control appears only while zoomed.
    await expect(canvas.queryByRole('button', { name: 'Fit board' })).not.toBeInTheDocument()
    surface.focus()
    await userEvent.keyboard('++')
    const fitBoard = await canvas.findByRole('button', { name: 'Fit board' })
    await expect(transformOf(surface)).not.toBe(fitted)

    // Zoomed in, a drag pans the board and still does not click.
    const zoomed = transformOf(surface)
    const start = centreOf(bears)
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: bears, coords: start },
      { target: bears, coords: { clientX: start.clientX - 60, clientY: start.clientY - 30 } },
      {
        keys: '[/MouseLeft]',
        target: bears,
        coords: { clientX: start.clientX - 60, clientY: start.clientY - 30 },
      },
    ])
    await expect(transformOf(surface)).not.toBe(zoomed)
    await expect(args.onCardClick).toHaveBeenCalledTimes(1)

    // Taps still reach cards while zoomed.
    await userEvent.click(canvas.getByRole('button', { name: 'Serra Angel' }))
    await expect(args.onCardClick).toHaveBeenLastCalledWith('Serra Angel')

    // Keyboard focus on a card outside the zoomed view brings it fully into view.
    const inView = (element: Element) => {
      const view = surface.getBoundingClientRect()
      const card = element.getBoundingClientRect()
      return (
        card.left >= view.left &&
        card.right <= view.right &&
        card.top >= view.top &&
        card.bottom <= view.bottom
      )
    }
    const cards = surface.querySelectorAll<HTMLElement>('section button')
    const corner = Array.from(cards).find((card) => !inView(card))
    await expect(corner).toBeDefined()
    corner!.focus()
    await waitFor(async () => {
      const view = surface.getBoundingClientRect()
      const card = corner!.getBoundingClientRect()
      await expect(card.left).toBeGreaterThanOrEqual(view.left)
      await expect(card.right).toBeLessThanOrEqual(view.right)
      await expect(card.top).toBeGreaterThanOrEqual(view.top)
      await expect(card.bottom).toBeLessThanOrEqual(view.bottom)
    })

    await userEvent.click(fitBoard)
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Fit board' })).not.toBeInTheDocument(),
    )
    await expect(transformOf(surface)).toBe(fitted)
    await expect(surface).toHaveFocus()
  },
}
