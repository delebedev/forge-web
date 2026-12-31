import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { AnnotationType, type AnnotationInfo } from '@engine/generated/gre'
import { withAttackTargets } from '@engine/state/combat-view'
import type { CardMeta } from '@engine/state/gre-view-types'
import { seatMarkers } from '@engine/state/seat-state'
import { createFixture } from './fixture-builder'
import { boardView } from '@features/match/board/board-view'
import { BoardStory } from './BoardStory'

const ART = {
  dryadArbor: 'https://cards.scryfall.io/normal/front/e/3/e3ddbebf-72cd-4d1b-ba0d-d94934654ab7.jpg',
  liliana: 'https://cards.scryfall.io/normal/front/e/f/efbb7256-9337-4183-8bda-a419f3f2c501.jpg',
  ragingGoblin:
    'https://cards.scryfall.io/normal/front/3/4/3480927c-10da-4817-9954-10aea2bc7100.jpg',
  tymna: 'https://cards.scryfall.io/normal/front/b/c/bc7cbe9b-324e-42b8-94e2-36e91cb32163.jpg',
  kraum: 'https://cards.scryfall.io/normal/front/5/5/557fcd17-6cb3-414a-b2b1-ea9ae32e5aec.jpg',
  atraxa: 'https://cards.scryfall.io/normal/front/d/0/d0d33d52-3d28-4635-b985-51e126289259.jpg',
}

function designation(id: number, seat: number, designationType: number, value?: number) {
  return {
    id,
    type: [AnnotationType.Designation],
    affectorId: seat,
    affectedIds: [seat],
    details: [
      { key: 'DesignationType', valueInt32: [designationType] },
      ...(value == null ? [] : [{ key: 'value', valueInt32: [value] }]),
    ],
  } satisfies AnnotationInfo
}

function counter(id: number, seat: number, counterType: number, count: number) {
  return {
    id,
    type: [AnnotationType.Counter],
    affectedIds: [seat],
    details: [
      { key: 'count', valueInt32: [count] },
      { key: 'counter_type', valueInt32: [counterType] },
    ],
  } satisfies AnnotationInfo
}

function commander(id: number, seat: number, grpId: number) {
  return {
    ...designation(id, seat, 1),
    details: [
      { key: 'DesignationType', valueInt32: [1] },
      { key: 'grpid', valueInt32: [grpId] },
    ],
  } satisfies AnnotationInfo
}

const COMMANDERS = new Map<number, CardMeta>([
  [801, { grpId: 801, name: 'Tymna the Weaver', imageUrl: ART.tymna }],
  [802, { grpId: 802, name: "Kraum, Ludevic's Opus", imageUrl: ART.kraum }],
  [803, { grpId: 803, name: "Atraxa, Praetors' Voice", imageUrl: ART.atraxa }],
])

/**
 * Both plates: the opponent's partners have dealt you commander damage, you have speed, the city's
 * blessing, poison and energy; your Atraxa has dealt them commander damage and they have poison.
 * Restored, the game was recovered and the totals are not known.
 */
function plateBoard(restored = false) {
  const fixture = createFixture()
  const markers = seatMarkers(
    [
      commander(10, 2, 801),
      commander(11, 2, 802),
      commander(12, 1, 803),
      designation(1, 1, 21, 3),
      designation(2, 1, 6),
      counter(3, 1, 3, 4),
      counter(4, 1, 35, 3),
      counter(5, 2, 3, 6),
    ],
    COMMANDERS,
    restored
      ? null
      : [
          { commanderSeatId: 2, grpId: 801, recipientSeatId: 1, damage: 12 },
          { commanderSeatId: 2, grpId: 802, recipientSeatId: 1, damage: 7 },
          { commanderSeatId: 1, grpId: 803, recipientSeatId: 2, damage: 9 },
        ],
  )
  const board = fixture.board({
    battlefield: [fixture.land('Plains'), fixture.land('Plains'), fixture.land('Mountain')],
    opponentBattlefield: [fixture.land('Swamp', { owner: 'opponent' })],
    life: [19, 31],
  })
  return {
    ...board,
    viewer: { ...board.viewer, markers: markers.get(1) ?? [] },
    opponent: board.opponent && { ...board.opponent, markers: markers.get(2) ?? [] },
  }
}

function duelResourcesBoard() {
  const board = plateBoard()
  const markers = seatMarkers([counter(1, 1, 3, 2), counter(2, 2, 3, 9)], new Map())
  return {
    ...board,
    viewer: { ...board.viewer, markers: markers.get(1) ?? [] },
    opponent: { ...board.opponent!, libraryCount: 0, markers: markers.get(2) ?? [] },
  }
}

/** The opponent attacks your Liliana with two goblins and you with a third. */
function splitAttackBoard() {
  const fixture = createFixture()
  const liliana = {
    ...fixture.card('Liliana of the Veil', {
      id: 300,
      type: 'Legendary Planeswalker — Liliana',
      art: ART.liliana,
    }),
    counters: [{ type: 7, name: 'Loyalty', count: 3 }],
  }
  const goblin = (id: number, attackTargetId: number) => ({
    ...fixture.card('Raging Goblin', {
      id,
      pt: '1/1',
      type: 'Creature — Goblin Berserker',
      art: ART.ragingGoblin,
      owner: 'opponent',
      attacking: true,
    }),
    attackTargetId,
  })
  const [battlefield = [], opponentBattlefield = []] = withAttackTargets([
    [liliana, fixture.land('Swamp'), fixture.land('Swamp')],
    [
      goblin(401, 300),
      goblin(402, 300),
      goblin(403, 1),
      fixture.land('Mountain', { owner: 'opponent' }),
    ],
  ])
  return fixture.board({
    battlefield,
    opponentBattlefield,
    phase: 'Combat',
    step: 'DeclareBlock',
    activeSeat: 'opponent',
    priority: 'self',
  })
}

/** Dryad Arbor is a land and a creature: it sits with Raging Goblin and its banner names both. */
function creatureLandBoard() {
  const fixture = createFixture()
  return fixture.board({
    battlefield: [
      fixture.card('Dryad Arbor', {
        pt: '1/1',
        type: 'Land Creature — Forest Dryad',
        art: ART.dryadArbor,
        rules:
          '(Dryad Arbor isn’t a spell, it’s affected by summoning sickness, and it has “{T}: Add {G}.”)',
      }),
      fixture.card('Raging Goblin', {
        pt: '1/1',
        type: 'Creature — Goblin Berserker',
        art: ART.ragingGoblin,
      }),
      fixture.land('Forest'),
      fixture.land('Forest'),
    ],
  })
}

const BOARDS = {
  plate: () => plateBoard(),
  plateRestored: () => plateBoard(true),
  duelResources: duelResourcesBoard,
  splitAttack: splitAttackBoard,
  creatureLand: creatureLandBoard,
}
type PlayerStateArgs = { scene: keyof typeof BOARDS; onLegalAction: ReturnType<typeof fn> }

const meta = {
  title: 'Gameplay/Objects/Player state',
  id: 'objects-player-state',
  parameters: { layout: 'fullscreen' },
  args: { scene: 'plate', onLegalAction: fn() },
  argTypes: {
    scene: { control: { type: 'inline-radio' }, options: Object.keys(BOARDS) },
    onLegalAction: { table: { disable: true } },
  },
  render: (args) => <BoardStory board={BOARDS[args.scene]()} onLegalAction={args.onLegalAction} />,
} satisfies Meta<PlayerStateArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Plate: Story = {
  play: async ({ canvasElement }) => {
    const plate = within(
      await within(canvasElement).findByRole('group', { name: 'Your counters and designations' }),
    )
    for (const name of [
      'Commander damage from Tymna the Weaver 12 of 21',
      "Commander damage from Kraum, Ludevic's Opus 7 of 21",
      'Your designation: Speed 3',
      "Your designation: City's blessing",
      'Poison 4',
      'Energy 3',
    ]) {
      await expect(plate.getByRole('button', { name })).toBeVisible()
    }
    const theirs = within(
      within(canvasElement).getByRole('group', { name: "Opponent's counters and designations" }),
    )
    await expect(
      theirs.getByRole('button', { name: "Commander damage from Atraxa, Praetors' Voice 9 of 21" }),
    ).toBeVisible()
    await expect(theirs.getByRole('button', { name: 'Poison 6' })).toBeVisible()
  },
}

export const DuelResources: Story = {
  args: { scene: 'duelResources' },
  parameters: {
    modes: {
      desktop: { viewport: { width: 1440, height: 900 } },
      tabletPortrait: { viewport: { width: 820, height: 1180 } },
      phoneLandscape: { viewport: { width: 844, height: 390 } },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const [owner, count] of [
      ['Your', 2],
      ["Opponent's", 9],
    ] as const) {
      const group = within(
        await canvas.findByRole('group', { name: owner + ' counters and designations' }),
      )
      const marker = group.getByRole('button', { name: 'Poison ' + count })
      await expect(marker.innerText).toMatch(new RegExp('Poison\\s+' + count))
    }
    if (matchMedia('(min-width:920px) and (min-height:590px)').matches) {
      const pile = canvas.getByRole('button', { name: 'Opponent library, 0, empty' })
      await expect(pile.querySelector('b')).toBeVisible()
      await userEvent.click(pile)
      const library = await canvas.findByRole('dialog', { name: 'Opponent · Library' })
      await expect(
        within(library.querySelector<HTMLElement>('#pile-view')!).getByText('Empty'),
      ).toBeVisible()
      await userEvent.click(within(library).getByRole('button', { name: 'Return to table' }))
    } else {
      const zones = canvas.getByRole('button', { name: /^Opponent zones/ })
      await expect(zones.innerText).toContain('Deck 0')
    }
  },
}

/** Tapping a chip explains it, inside the viewport. */
export const PlateExplained: Story = {
  play: async ({ canvasElement }) => {
    const chip = await within(canvasElement).findByRole('button', {
      name: "Commander damage from Kraum, Ludevic's Opus 7 of 21",
    })
    await userEvent.click(chip)
    const body = within(canvasElement.ownerDocument.body)
    const explanation = await body.findByText(/Kraum, Ludevic's Opus has dealt 7 combat damage/)
    await expect(explanation).toHaveTextContent(
      '21 combat damage from one commander loses the game',
    )
    const box = explanation.closest('[role="dialog"]')?.getBoundingClientRect()
    await expect(box && box.left >= 0 && box.right <= window.innerWidth).toBe(true)
  },
}

/** With card art hidden, partners' totals stay apart by name, on a desktop and on a phone. */
export const PlateWithoutArt: Story = {
  parameters: { modes: { phonePortrait: { viewport: { width: 390, height: 844 } } } },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector('.tabletop-surface[data-phase]')).toBeInTheDocument(),
    )
    await new Promise((resolve) => requestAnimationFrame(resolve))
    boardView.setHideCardArt(true)
    await canvasElement.ownerDocument.fonts.ready
    const plate = within(
      await within(canvasElement).findByRole('group', { name: 'Your counters and designations' }),
    )
    // Without their art, partners' totals stay apart by name, on a phone as on a desktop.
    for (const [name, label, phoneLabel] of [
      ['Commander damage from Tymna the Weaver 12 of 21', 'Tymna the Weaver', 'Tymna'],
      ["Commander damage from Kraum, Ludevic's Opus 7 of 21", 'Kraum', 'Kraum'],
    ] as const) {
      const chip = await plate.findByRole('button', { name })
      await waitFor(() => expect(chip.querySelector('img')).toBeNull())
      // The visible text is the mark, then exactly one of the two labels, then the total.
      const visible = window.innerWidth <= 600 ? phoneLabel : label
      await expect(chip.innerText.replace(/\s+/g, ' ')).toMatch(
        new RegExp(`^${label[0]} ?${visible} \\d`),
      )
    }
    for (const chip of canvasElement.querySelectorAll<HTMLElement>('[data-marker]')) {
      await expect(chip.scrollWidth).toBeLessThanOrEqual(chip.clientWidth)
      await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
    }
  },
}

/** After a recovery that could not rebuild the totals, commander damage reads unknown, never 0. */
export const PlateRestored: Story = {
  args: { scene: 'plateRestored' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole('button', { name: 'Commander damage from Tymna the Weaver unknown' }),
    ).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /Commander damage .* 0 of 21/ })).toBeNull()
  },
}

export const SplitAttack: Story = {
  args: { scene: 'splitAttack' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll('[aria-description="Attacks Liliana of the Veil"]'),
      ).toHaveLength(2),
    )
    await expect(
      canvasElement.querySelector('[data-card="Liliana of the Veil"]'),
    ).toHaveAccessibleDescription(/Attacked by 2 creatures/)
  },
}

export const CreatureLand: Story = {
  args: { scene: 'creatureLand' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      const arbor = canvasElement
        .querySelector('[data-card="Dryad Arbor"]')
        ?.closest('[role=region]')
      const goblin = canvasElement.querySelector('[data-card="Raging Goblin"]')
      await expect(arbor).toHaveAttribute('aria-label', 'Your creatures')
      await expect(goblin?.closest('[role=region]')).toBe(arbor)
    })
  },
}
