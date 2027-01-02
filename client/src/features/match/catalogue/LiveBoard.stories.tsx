import { WIDE_TABLE_QUERY } from '../tabletop/wide-table'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactElement } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { optionalActionInstruction } from '@engine/runtime/prompts/optional-action'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { withAttackTargets } from '@engine/state/combat-view'
import type { OptionalActionPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import { seatMarkers } from '@engine/state/seat-state'
import {
  ActionType,
  AnnotationType,
  CounterType,
  GameObjectType,
  ZoneType,
} from '@engine/generated/gre'
import type { SavedMessages } from '@engine/testing/saved-messages'
import graveyardExiled from '@engine/testing/saved-messages/graveyard-exiled.json'
import stackedSpell from '@engine/testing/saved-messages/spell-on-the-stack.json'
import { boardView } from '@features/match/board/board-view'
import { layoutViews, otherFaceViews } from '@shared/cards/ComposedCardBody.stories.fixtures'
import { BoardStory } from './BoardStory'
import { createFixture } from './fixture-builder'
import { openingHandBoard } from './fixtures'
import { openSavedMatch, SavedMatchBoard } from './SavedMessagesStory'

const meta = {
  title: 'Gameplay/Live board',
  id: 'live-board',
  parameters: {
    layout: 'fullscreen',
    controls: { disable: true },
    docs: {
      description: {
        component: 'What the live board says about the objects on it, by name and description.',
      },
    },
  },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>
type Mount = (ui: ReactElement) => Promise<unknown>

/** Mounts `board`, or replaces the one already mounted, and waits for the table. */
async function show(mount: Mount, board: BoardSnapshot) {
  await mount(<BoardStory board={board} onLegalAction={fn()} />)
  await waitFor(() =>
    expect(document.querySelector('.tabletop-surface[data-phase]')).toBeInTheDocument(),
  )
  await new Promise((resolve) => requestAnimationFrame(resolve))
}

const piece = (name: string) =>
  waitFor(() => {
    const element = document.querySelector<HTMLElement>(`[data-piece][data-card="${name}"]`)
    if (!element) {
      throw new Error(`${name} is not on the board`)
    }
    return element
  })

/** Opens a piece's card reader from the keyboard. */
async function read(element: HTMLElement) {
  element.focus()
  await userEvent.keyboard('{Enter}')
}

export const AttackedPlaneswalker: Story = {
  name: 'Attacked planeswalker',
  play: async ({ mount }) => {
    const fixture = createFixture()
    const goblin = {
      ...fixture.card('Raging Goblin', { pt: '1/1', type: 'Creature — Goblin', attacking: true }),
      attackTargetId: 300,
    }
    const liliana = fixture.card('Liliana of the Veil', {
      id: 300,
      type: 'Legendary Planeswalker — Liliana',
      owner: 'opponent',
    })
    const [battlefield = [], opponentBattlefield = []] = withAttackTargets([[goblin], [liliana]])
    await show(
      mount,
      fixture.board({ battlefield, opponentBattlefield, phase: 'Combat', step: 'DeclareBlock' }),
    )
    await expect(await piece('Liliana of the Veil')).toHaveAccessibleDescription(
      /^Attacked by 1 creature · Raging Goblin/,
    )
  },
}

export const LandCreature: Story = {
  name: 'Land creature',
  play: async ({ mount }) => {
    const fixture = createFixture()
    const arbor = fixture.card('Dryad Arbor', { pt: '1/1', type: 'Land Creature — Forest Dryad' })
    await show(mount, fixture.board({ battlefield: [arbor] }))
    await expect(await piece('Dryad Arbor')).toHaveAccessibleName(/Land Creature/)
  },
}

export const PermanentEffects: Story = {
  name: 'Effects on a permanent',
  play: async ({ mount }) => {
    const fixture = createFixture()
    const token = {
      ...fixture.card('Goblin Shaman', { pt: '2/2', type: 'Token Creature — Goblin Shaman' }),
      objectType: GameObjectType.Token,
    }
    const temporary = {
      ...token,
      instanceId: token.instanceId + 1,
      temporaryRemoval: { abilityGrpId: 192424 },
    }
    const creature = {
      ...fixture.card('Hopeful Initiate', { id: 103, pt: '1/2', type: 'Creature — Human Warlock' }),
      ownerSeatId: 2,
      permanentEffects: [
        {
          source: {
            instanceId: 210,
            name: 'Claim the Firstborn',
            text: 'Gain control of target creature with mana value 3 or less until end of turn.',
          },
          changes: ['control' as const],
        },
      ],
    }
    const cookie = {
      ...fixture.card('Tough Cookie', {
        id: 104,
        pt: '4/4',
        type: 'Artifact Creature — Food Golem',
      }),
      permanentEffects: [
        {
          source: {
            instanceId: 211,
            name: 'The Blackstaff of Waterdeep',
            text: 'The target becomes a 4/4 artifact creature for as long as this stays tapped.',
          },
          changes: ['stats' as const],
          targeted: true as const,
        },
      ],
    }
    const food = {
      ...fixture.card('Food', { id: 105, pt: '4/4', type: 'Token Artifact Creature — Food' }),
      permanentEffects: [
        {
          source: {
            instanceId: cookie.instanceId,
            name: cookie.name,
            text: 'The target becomes a 4/4 artifact creature until end of turn.',
          },
          changes: ['types' as const, 'stats' as const],
        },
      ],
    }
    const aura = {
      ...fixture.card('Control Magic', {
        id: 213,
        type: 'Enchantment — Aura',
        rules: 'Enchant creature\nYou control enchanted creature.',
      }),
      attachedTo: { kind: 'permanent' as const, instanceId: 212 },
    }
    const enchanted = {
      ...fixture.card('Grizzly Bears', { id: 212, pt: '2/2', type: 'Creature — Bear' }),
      ownerSeatId: 2,
      permanentEffects: [
        { source: { instanceId: aura.instanceId, name: aura.name }, changes: ['control' as const] },
      ],
    }
    await show(
      mount,
      fixture.board({ battlefield: [temporary, token, creature, cookie, food, enchanted, aura] }),
    )
    const body = within(document.body)
    const inspect = async (instanceId: number) => {
      const tile = await waitFor(() => {
        const button = document.querySelector<HTMLElement>(
          `[data-piece][data-instance-id="${instanceId}"]`,
        )
        if (!button) {
          throw new Error(`Missing permanent ${instanceId}`)
        }
        return button
      })
      await read(tile)
      return body.findByRole('dialog')
    }
    await expect(await inspect(token.instanceId)).not.toHaveTextContent('Sacrifice at end step')
    await userEvent.click(body.getByRole('button', { name: 'Return to table' }))
    await expect(await inspect(temporary.instanceId)).toHaveTextContent('Sacrifice at end step')
    await userEvent.click(body.getByRole('button', { name: 'Return to table' }))
    const borrowed = await inspect(creature.instanceId)
    await expect(borrowed).toHaveTextContent('Owned by Opponent')
    await expect(borrowed).toHaveTextContent('Controlled by you')
    await expect(borrowed).toHaveTextContent('Claim the Firstborn')
    await userEvent.click(body.getByRole('button', { name: 'Return to table' }))
    await expect(await inspect(food.instanceId)).toHaveTextContent('Tough Cookie')
    await expect(body.getByRole('dialog')).not.toHaveTextContent('The Blackstaff of Waterdeep')
    await userEvent.click(body.getByRole('button', { name: 'Return to table' }))
    await expect(await inspect(cookie.instanceId)).toHaveTextContent(
      'Targeted by The Blackstaff of Waterdeep',
    )
    await userEvent.click(body.getByRole('button', { name: 'Return to table' }))
    const attached = await inspect(enchanted.instanceId)
    const link = within(attached).getByRole('button', { name: /Control Magic/ })
    await expect(link).toHaveTextContent('Changes control.')
    await userEvent.click(link)
    await expect(body.getByRole('dialog')).toHaveTextContent('You control enchanted creature.')
  },
}

export const RetainedUntapTarget: Story = {
  name: 'Target link during an untap choice',
  parameters: { modes: { desktop: { viewport: { width: 1440, height: 900 } } } },
  play: async ({ mount }) => {
    const fixture = createFixture()
    const source = fixture.card('The Blackstaff of Waterdeep', {
      type: 'Legendary Artifact',
      tapped: true,
    })
    const cookie = fixture.card('Tough Cookie', {
      pt: '4/4',
      type: 'Artifact Creature — Food Golem',
    })
    const effect = {
      source: { instanceId: source.instanceId, name: source.name },
      changes: ['stats' as const],
    }
    const food = {
      ...fixture.card('Food', { pt: '4/4', type: 'Token Artifact Creature — Food' }),
      permanentEffects: [effect],
    }
    const board = fixture.board({
      battlefield: [source, { ...cookie, permanentEffects: [{ ...effect, targeted: true }] }, food],
      phase: 'Beginning',
      step: 'Untap',
    })
    const optional: OptionalActionPromptView = {
      interactionKey: 1,
      kind: 'optionalAction',
      message: 'Untap The Blackstaff of Waterdeep?',
      result: '',
      canSubmit: true,
      untapTargetId: source.instanceId,
    }
    const arrows = () => document.querySelectorAll('[data-kind="retained-target"] .stem')
    await show(mount, board)
    await expect(arrows()).toHaveLength(0)
    await show(mount, {
      ...board,
      prompt: { ...optional, instruction: optionalActionInstruction(optional) },
    })
    await waitFor(() => expect(arrows()).toHaveLength(1))
    await expect(arrows()[0]).toHaveAttribute('data-from', String(source.instanceId))
    await expect(arrows()[0]).toHaveAttribute('data-to', String(cookie.instanceId))
    await show(mount, {
      ...board,
      battlefield: [{ ...source, tapped: false }, { ...cookie, powerToughness: '2/2' }, food],
    })
    await waitFor(() => expect(arrows()).toHaveLength(0))
  },
}

async function openLoyaltyChoice(
  mount: Mount,
  printed: [cost: string, text: string][],
  offered: string,
) {
  const rules = printed.map(([cost, text]) => `[${cost}]: ${text}`).join('\n')
  const fixture = createFixture()
  const walker = {
    ...fixture.card('Jace', { type: 'Token Legendary Planeswalker — Jace', rules }),
    loyaltyAbilities: printed.map(([cost, text], index) => ({ grpId: index + 1, cost, text })),
    counters: [{ type: 7, name: 'Loyalty', count: 2 }],
  }
  const action = fixture.action(`Jace — ${offered}`, {
    card: walker,
    actionType: ActionType.Activate,
    zoneType: ZoneType.Battlefield,
    abilityGrpId: 1,
    abilityText: offered,
  })
  await show(mount, fixture.board({ battlefield: [walker], legalActions: [action] }))
  await read(await piece(walker.name))
  return within(document.body).findByRole('dialog', { name: /Jace/ })
}

/** Every loyalty ability side by side with its cost. The only one available still asks. */
export const LoyaltyChoice: Story = {
  name: 'Choosing a loyalty ability',
  parameters: {
    modes: {
      desktop: { viewport: { width: 1440, height: 900 } },
      phone: { viewport: { width: 390, height: 844 } },
    },
  },
  play: async ({ mount }) => {
    const choice = await openLoyaltyChoice(
      mount,
      [
        ['−1', 'Surveil 1.'],
        ['−3', 'Draw a card.'],
      ],
      'Surveil 1. (Look at the top card of your library. You may put it into your graveyard.)',
    )
    await expect(within(choice).getByRole('button', { name: '−1: Surveil 1.' })).toBeEnabled()
    await expect(within(choice).getByRole('button', { name: /^−3.*Unavailable/ })).toBeDisabled()
  },
}

/** Four abilities with long texts fit in one row on a desktop. */
export const FourLoyaltyAbilities: Story = {
  name: 'Four loyalty abilities',
  parameters: { modes: { desktop: { viewport: { width: 1440, height: 900 } } } },
  play: async ({ mount }) => {
    const look =
      'Look at the top card of target player’s library. You may put that card on the bottom of that player’s library.'
    const choice = await openLoyaltyChoice(
      mount,
      [
        ['+2', look],
        [
          '0',
          'Draw three cards, then put two cards from your hand on top of your library in any order.',
        ],
        ['−1', 'Return target creature to its owner’s hand.'],
        [
          '−12',
          'Exile all cards from target player’s library, then that player shuffles their hand into their library.',
        ],
      ],
      look,
    )
    const row = choice.querySelector('.cast-versions')!
    await expect(row.querySelectorAll('.cast-version')).toHaveLength(4)
    if (innerWidth >= 1440) {
      await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
    }
  },
}

export const LoyaltyUses: Story = {
  name: 'Loyalty uses left',
  play: async ({ mount }) => {
    const fixture = createFixture()
    const garruk = fixture.card('Garruk, Apex Predator', {
      type: 'Legendary Planeswalker — Garruk',
    })
    const withUses = (loyaltyActivationsRemaining: number) =>
      fixture.board({ battlefield: [{ ...garruk, loyaltyActivationsRemaining }] })
    await show(mount, withUses(1))
    await expect(await piece(garruk.name)).toHaveAccessibleName(/, 1 use left/)
    await show(mount, withUses(0))
    await waitFor(async () =>
      expect(await piece(garruk.name)).toHaveAccessibleName(/, 0 uses left/),
    )
  },
}

export const OneOffer: Story = {
  name: 'One offered action',
  play: async ({ mount }) => {
    const fixture = createFixture()
    const arguel = fixture.card("Arguel's Blood Fast", { type: 'Legendary Enchantment' })
    const offer = fixture.action("Arguel's Blood Fast — Draw a card.", { card: arguel })
    await show(mount, fixture.board({ battlefield: [arguel], legalActions: [offer] }))
    await waitFor(async () => expect(await piece(arguel.name)).toHaveAccessibleName(offer.label))
  },
}

export const Keywords: Story = {
  play: async ({ mount }) => {
    const fixture = createFixture()
    const sliver = fixture.card('Sentinel Sliver', { pt: '2/2', type: 'Creature — Sliver' })
    const withKeywords = (keywords: string[]) =>
      fixture.board({ battlefield: [{ ...sliver, keywords }] })
    await show(mount, withKeywords(['Flying', 'Haste']))
    await expect(await piece(sliver.name)).toHaveAccessibleName(/Flying, Haste/)
    await show(mount, withKeywords(['Haste']))
    await waitFor(async () => expect(await piece(sliver.name)).not.toHaveAccessibleName(/Flying/))
    await expect(await piece(sliver.name)).toHaveAccessibleName(/Haste/)
  },
}

export const GoToCombat: Story = {
  name: 'Go to combat from a creature',
  play: async ({ mount }) => {
    const fixture = createFixture()
    const lions = fixture.card('Savannah Lions', { pt: '2/1', type: 'Creature — Cat' })
    const sick: CardView = {
      ...fixture.card('Grizzly Bears', { pt: '2/2', type: 'Creature — Bear' }),
      hasSummoningSickness: true,
    }
    await show(mount, fixture.board({ battlefield: [lions, sick] }))
    const body = within(document.body)
    await read(await piece(lions.name))
    await expect(await body.findByRole('button', { name: 'Go to combat' })).toBeVisible()
    await userEvent.click(body.getByRole('button', { name: 'Return to table' }))
    await read(await piece(sick.name))
    await expect(await body.findByRole('dialog')).toHaveTextContent('Summoning sickness')
    await expect(body.queryByRole('button', { name: 'Go to combat' })).toBeNull()
  },
}

/** A printed half must not inherit the uppercase labels from the surrounding table. */
export const MultipartHand: Story = {
  play: async ({ mount }) => {
    const fixture = createFixture()
    const multipart = layoutViews.filter(
      (c) => c.faceLayout === 'Split' || c.faceLayout === 'Adventure',
    )
    const hand = [
      ...multipart,
      fixture.land('Forest'),
      fixture.land('Mountain'),
      ...otherFaceViews.filter((c) => c.faceLayout === 'Modal' || c.name === 'Delver of Secrets'),
    ]
    const saga = fixture.card('Summon: Valefor', {
      pt: '6/5',
      type: 'Enchantment Creature — Saga Drake',
      keywords: ['Flying'],
    })
    const counters = [
      { type: CounterType.P1P1, name: '+1/+1', count: 1 },
      { type: CounterType.Lore, name: 'Lore', count: 3 },
    ]
    const checkTypes = async (halves: number) =>
      waitFor(async () => {
        const types = [
          ...document.querySelectorAll(':is([data-layout=room],[data-layout=split]) small'),
        ]
        await expect(types).toHaveLength(halves)
        await expect(
          types.every((type) => {
            const name = type.parentElement?.querySelector('header strong, div > span:first-child')
            const style = getComputedStyle(type)
            return (
              name &&
              style.textTransform !== 'uppercase' &&
              parseFloat(style.fontSize) <= parseFloat(getComputedStyle(name).fontSize)
            )
          }),
        ).toBe(true)
      })
    await show(mount, { ...openingHandBoard(), hand })
    await checkTypes(5)
    await show(mount, fixture.board({ hand, battlefield: [{ ...saga, counters }] }))
    const wide = matchMedia(WIDE_TABLE_QUERY).matches
    await checkTypes(wide ? 1 : 5)
    if (wide) {
      for (const [name, left, right] of [
        ['Dead // Gone', 'Dead', 'Gone'],
        ['Delver of Secrets', 'Delver of Secrets', 'Insectile Aberration'],
        ['Shatterskull Smashing', 'Shatterskull Smashing', 'Shatterskull, the Hammer Pass'],
        ['Surgical Suite // Hospital Room', 'Surgical Suite', 'Hospital Room'],
      ]) {
        await waitFor(async () => {
          const tile = document.querySelector(`[data-hand-face="${name}"]`)
          await expect(tile?.firstElementChild).toHaveTextContent(left)
          await expect(tile?.querySelector('.other-pane')).toHaveTextContent(right)
        })
      }
    }
    if (document.querySelector<HTMLElement>('#preview')?.offsetWidth) {
      const room = await piece('Surgical Suite // Hospital Room')
      room.focus()
      await checkTypes(wide ? 3 : 7)
      room.blur()
    }
  },
}

/** Your lands, two tapped, and your energy. */
function tappedLandsBoard() {
  const fixture = createFixture()
  const board = fixture.board({
    battlefield: [
      fixture.land('Mountain', { tapped: true }),
      fixture.land('Mountain', { tapped: true }),
      fixture.land('Forest'),
    ],
  })
  const energy = {
    id: 1,
    type: [AnnotationType.Counter],
    affectedIds: [1],
    details: [
      { key: 'count', valueInt32: [3] },
      { key: 'counter_type', valueInt32: [35] },
    ],
  }
  const markers = seatMarkers([energy], new Map(), [])
  return { ...board, viewer: { ...board.viewer, markers: markers.get(1) ?? [] } }
}

export const TappedLandsAndCounters: Story = {
  name: 'Tapped lands and counters',
  play: async ({ mount }) => {
    await show(mount, tappedLandsBoard())
    const canvas = within(document.body)
    const markers = await canvas.findByRole('group', { name: 'Your counters and designations' })
    await waitFor(() =>
      expect(canvas.getByRole('region', { name: 'Your lands' })).toHaveAccessibleDescription(
        '2 tapped lands',
      ),
    )
    const life = document.querySelector('#player')!.getBoundingClientRect()
    const counters = markers.getBoundingClientRect()
    await expect(counters.left).toBeGreaterThanOrEqual(life.right)
    for (const land of document.querySelectorAll('#lands [data-tapped="true"]')) {
      await expect(land.getBoundingClientRect().left).toBeGreaterThan(life.right)
    }
  },
}

/** Card art turned off also hides an image that arrives afterwards. */
export const LateCardArt: Story = {
  name: 'Card art arriving after it is turned off',
  play: async ({ mount }) => {
    const fixture = createFixture()
    await show(
      mount,
      fixture.board({ battlefield: [fixture.card('Grizzly Bears', { pt: '2/2' })] }),
    )
    boardView.setHideCardArt(true)
    const bears = await piece('Grizzly Bears')
    await waitFor(() =>
      expect(bears.closest('[data-card-art]')).toHaveAttribute('data-card-art', 'off'),
    )
    const late = new Image()
    late.src =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1kAAAAASUVORK5CYII='
    bears.append(late)
    await late.decode()
    await expect(late).not.toBeVisible()
    late.remove()
  },
}

/** A playmat chosen in Game menu replaces the table background at once. */
export const Playmat: Story = {
  name: 'Choosing a playmat',
  play: async ({ mount }) => {
    await show(mount, createFixture().board())
    const board = document.querySelector<HTMLElement>('[data-board]')!
    const surface = board.querySelector<HTMLElement>('.tabletop-surface')!
    const background = () => getComputedStyle(surface, '::before').backgroundImage
    const body = within(document.body)
    await userEvent.click(await body.findByRole('button', { name: 'Game menu' }))
    await userEvent.click(body.getByRole('button', { name: 'Settings' }))
    const choose = async (name: string) => {
      await userEvent.click(body.getByRole('radio', { name }))
      await waitFor(() => expect(board).toHaveAttribute('data-playmat', name))
      return background()
    }
    await expect(await choose('Jade')).toContain('jade')
    await expect(await choose('Ginkgo')).toContain('ginkgo')
    await expect(await choose('Classic')).toBe('none')
  },
}

export const KnownOpponentHand: Story = {
  name: "Known cards in the opponent's hand",
  play: async ({ mount }) => {
    const fixture = createFixture()
    const bolt = fixture.card('Lightning Bolt', { owner: 'opponent' })
    const withHand = (opponentHand: CardView[]) => ({ ...fixture.board(), opponentHand })
    const inspectBolt = { name: "Inspect Lightning Bolt in opponent's hand" }
    const body = within(document.body)
    await show(mount, withHand([bolt]))
    await expect(await body.findByRole('button', inspectBolt)).toBeVisible()
    await show(mount, withHand([]))
    await waitFor(() => expect(body.queryByRole('button', inspectBolt)).toBeNull())
  },
}

export const OwnFaceDownCard: Story = {
  name: 'Reading your face-down card',
  play: async ({ mount }) => {
    const fixture = createFixture()
    const printed = fixture.card('Willbender', { pt: '1/2', type: 'Creature — Human Wizard' })
    const hidden: CardView = {
      ...printed,
      name: 'Face-down creature',
      typeLine: 'Creature',
      powerToughness: '2/2',
      faceDown: true,
      hiddenFace: printed,
      hiddenFaceSoleViewer: true,
    }
    await show(mount, fixture.board({ battlefield: [hidden] }))
    const tile = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        `[data-piece][data-instance-id="${hidden.instanceId}"]`,
      )
      if (!element) {
        throw new Error('the face-down card is not on the board')
      }
      return element
    })
    await read(tile)
    await expect(await within(document.body).findByRole('dialog')).toHaveTextContent(
      'Only you can see this face.',
    )
  },
}

/** Saved engine messages: Relic of Progenitus's ability resolves while your zones are open. */
export const OpenZonesFollowPlay: Story = {
  name: 'Open zones follow play',
  play: async ({ mount }) => {
    const match = openSavedMatch(graveyardExiled as unknown as SavedMessages, {
      // Later priority requests already include the exile. Hold the actual move
      // until reply(), regardless of how quickly the board presents the frames.
      beforeReply: (message) => !!message.actionsAvailableReq && message.gameStateId === 2,
    })
    await mount(<SavedMatchBoard match={match} />)
    const body = within(document.body)
    await userEvent.click(
      await body.findByRole('button', { name: /^Your zones,/ }, { timeout: 10_000 }),
    )
    const zones = await body.findByRole('dialog', { name: 'Your zones' })
    const corpses = (zone: string) =>
      zones.querySelectorAll(
        `[data-zone="${zone}"][data-owner="self"] [data-card="Walking Corpse"]`,
      )
    const shown = () => [corpses('graveyard').length, corpses('exile').length]
    await waitFor(() => expect(shown()).toEqual([1, 0]))
    match.reply()
    await waitFor(() => expect(shown()).toEqual([0, 1]))
    await expect(zones).toBeVisible()
    await userEvent.click(within(zones).getByRole('button', { name: 'Return to table' }))
    await waitFor(() => expect(zones).not.toBeVisible())
  },
}

/** The topmost element at a point must belong to the element the player aims at. */
function topmostAt(target: Element, x: number, y: number) {
  const hit = document.elementFromPoint(x, y)
  return x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight && !!hit && target.contains(hit)
}

/** What takes a click instead of `target`, on a grid over all of it. */
function coveredPoints(target: Element) {
  const box = target.getBoundingClientRect()
  const covered: string[] = []
  for (let y = box.top + 2; y < box.bottom - 1; y += 4) {
    for (let x = box.left + 3; x < box.right - 2; x += 4) {
      if (!topmostAt(target, x, y)) {
        const hit = document.elementFromPoint(x, y)
        covered.push(hit?.closest('[data-card]')?.getAttribute('data-card') ?? hit?.id ?? 'nothing')
      }
    }
  }
  return covered
}

/**
 * Names the hand cards and controls a player cannot press. Each card tucks under its left neighbour,
 * so it is aimed at in the strip it shows.
 */
function outOfReach(controls: (string | RegExp)[]) {
  const covered: string[] = []
  let right: number | undefined
  for (const card of document.querySelectorAll(
    '[data-zone="hand"][data-owner="self"] [data-card]',
  )) {
    const box = card.getBoundingClientRect()
    const left = right ?? box.left
    right = box.right
    const y = (box.top + Math.min(box.bottom, innerHeight)) / 2
    if (!topmostAt(card, left + (box.right - left) * 0.3, y)) {
      covered.push(card.getAttribute('data-card')!)
    }
  }
  const body = within(document.body)
  const targets = [
    document.querySelector('[aria-label="Cards outside your hand"] [data-card]'),
    ...controls.map((name) => body.queryByRole('button', { name })),
  ]
  targets.forEach((target, index) => {
    const box = target?.getBoundingClientRect()
    if (
      !box ||
      box.left < 0 ||
      box.right > innerWidth + 0.5 ||
      box.bottom > innerHeight + 0.5 ||
      !topmostAt(target!, box.left + box.width / 2, box.top + box.height / 2)
    ) {
      covered.push(index ? String(controls[index - 1]) : 'commander')
    }
  })
  return covered
}

/** Saved engine messages: Llanowar Elves waits on the stack over a full hand and a commander. */
export const SpellOnTheStackLeavesHandReachable: Story = {
  name: 'Spell on the stack leaves the hand reachable',
  parameters: {
    modes: {
      phone: { viewport: { width: 390, height: 844 } },
      tallPhone: { viewport: { width: 412, height: 915 } },
      desktop: { viewport: { width: 1280, height: 800 } },
    },
  },
  play: async ({ mount }) => {
    const match = openSavedMatch(stackedSpell as unknown as SavedMessages)
    await mount(<SavedMatchBoard match={match} />)
    const body = within(document.body)
    // A first mount draws the whole table; the engine's cards then travel to their places.
    await waitFor(
      async () => {
        await expect(body.getByRole('region', { name: 'Your lands' })).toHaveAccessibleDescription(
          '1 tapped land',
        )
        await expect(document.querySelector('#lands [data-tapped="true"]')).toBeVisible()
        await expect(body.getByRole('button', { name: /^Llanowar Elves ·/ })).toBeVisible()
      },
      { timeout: 10_000 },
    )
    await waitFor(() =>
      expect(
        document.querySelectorAll('[data-zone="hand"][data-owner="self"] [data-card]'),
      ).toHaveLength(6),
    )
    await waitFor(() => expect(outOfReach(['Resolve', 'Pass turn', 'Game menu'])).toEqual([]))
    const options = body.getByRole('button', { name: 'Game menu' })
    await userEvent.click(options)
    const control = body.getByRole('button', { name: 'Full control' })
    await expect(control).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(options)
  },
}

/**
 * Read an opposing creature alongside the plain list of offers, which a card that prints no
 * loyalty costs gets. On a phone the fanned hand must leave the return control reachable.
 */
export const ReturnToChoiceOverFullHand: Story = {
  name: 'Return to a choice over a full hand',
  parameters: {
    modes: {
      laptop: { viewport: { width: 1280, height: 720 } },
      desktop: { viewport: { width: 1920, height: 1080 } },
      phone: { viewport: { width: 390, height: 844 } },
    },
  },
  play: async ({ mount }) => {
    const fixture = createFixture()
    const liliana = fixture.card('Liliana of the Veil', {
      type: 'Legendary Planeswalker — Liliana',
    })
    const ability = (text: string, abilityGrpId: number) =>
      fixture.action(`Liliana of the Veil — ${text}`, {
        card: liliana,
        actionType: ActionType.Activate,
        abilityGrpId,
        abilityText: text,
      })
    await show(
      mount,
      fixture.board({
        battlefield: [liliana],
        opponentBattlefield: [fixture.card('Hill Giant', { pt: '3/3', owner: 'opponent' })],
        hand: Array.from({ length: 10 }, () => fixture.card('Grizzly Bears', { pt: '2/2' })),
        legalActions: [
          ability('+1: Each player discards a card.', 1),
          ability('−2: Target player sacrifices a creature.', 2),
        ],
      }),
    )
    await waitFor(() =>
      expect(
        document.querySelectorAll('[data-zone="hand"][data-owner="self"] [data-card]'),
      ).toHaveLength(10),
    )
    await read(await piece(liliana.name))
    const body = within(document.body)
    const choice = await body.findByRole('dialog', { name: /Liliana of the Veil/ })
    if (choice.closest('[data-layout="table"]')) {
      const giant = await piece('Hill Giant')
      giant.focus()
      await expect(giant).toHaveFocus()
      await expect(
        await body.findByRole('complementary', { name: 'Hill Giant inspection' }),
      ).toBeVisible()
      const sacrifice = within(choice).getByRole('button', { name: /sacrifices a creature/ })
      await expect(sacrifice).toBeVisible()
      await waitFor(() => expect(coveredPoints(sacrifice)).toEqual([]))
      return
    }
    await userEvent.click(within(choice).getByRole('button', { name: 'View battlefield' }))
    const back = await body.findByRole('button', { name: 'Return to Liliana of the Veil' })
    await waitFor(() => expect(coveredPoints(back)).toEqual([]))
    const box = back.getBoundingClientRect()
    await userEvent.click(
      document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)!,
    )
    await waitFor(() => expect(choice).toBeVisible())
  },
}
