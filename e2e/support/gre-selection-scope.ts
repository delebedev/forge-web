import { expect, type Locator, type Page } from '@playwright/test'
import { ZoneType } from '../../client/src/engine/generated/gre'
import type { GreStore } from '../../client/src/engine/runtime/gre-store'
import type { CardView } from '../../client/src/engine/state/gre-view-types'

export type SelectionSpec = { side?: string; zone: string; cards: string[] }
type SelectionSide = 'ours' | 'opponent'
type SelectionZone = 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'sideboard' | 'library'
type SelectionScope = { side: SelectionSide; zone: SelectionZone }
type SelectionCard = Pick<CardView, 'instanceId' | 'name' | 'controllerSeatId'>
type SelectionBoard = {
  viewerSeatId: number
  opponentSeatId: number
  hand: SelectionCard[]
  opponentHand: SelectionCard[]
  battlefield: SelectionCard[]
  opponentBattlefield: SelectionCard[]
  graveyard: SelectionCard[]
  opponentGraveyard: SelectionCard[]
  exile: SelectionCard[]
  opponentExile: SelectionCard[]
  sideboard: SelectionCard[]
  inspectableCards?: SelectionCard[]
}

export function selectionScope(spec: Pick<SelectionSpec, 'side' | 'zone'>): SelectionScope {
  const side = spec.side === undefined ? 'ours' : spec.side
  if (side !== 'ours' && side !== 'opponent') {
    throw new Error(`Unsupported browser selection side: ${String(side)}`)
  }
  switch (spec.zone) {
    case 'hand':
    case 'battlefield':
    case 'graveyard':
    case 'exile':
    case 'library':
      return { side, zone: spec.zone }
    case 'sideboard':
      if (side === 'ours') {
        return { side, zone: spec.zone }
      }
      break
  }
  throw new Error(`Unsupported browser selection zone: ${side} ${spec.zone}`)
}

function selectionZoneCards(
  board: SelectionBoard,
  { side, zone }: SelectionScope,
): SelectionCard[] {
  const ours = side === 'ours'
  switch (zone) {
    case 'hand':
      return ours ? board.hand : board.opponentHand
    case 'battlefield':
      return ours ? board.battlefield : board.opponentBattlefield
    case 'graveyard':
      return ours ? board.graveyard : board.opponentGraveyard
    case 'exile':
      return ours ? board.exile : board.opponentExile
    case 'sideboard':
      return board.sideboard
    case 'library': {
      const seatId = ours ? board.viewerSeatId : board.opponentSeatId
      return seatId > 0
        ? (board.inspectableCards ?? []).filter((card) => card.controllerSeatId === seatId)
        : []
    }
  }
}

type RenderedSelection = { id: number; zoneType: number }

export function selectionInstanceIds(
  board: SelectionBoard,
  scope: SelectionScope,
  name: string | null,
  rendered: RenderedSelection[],
): number[] {
  const cards = selectionZoneCards(board, scope)
  const named = new Set(
    cards
      .filter((card) => name == null || card.name.toLowerCase() === name.toLowerCase())
      .map((card) => card.instanceId),
  )
  return rendered
    .filter(({ id, zoneType }) => {
      // The board projects all revealed cards together. The prompt supplies each library choice's zone.
      return named.has(id) && (scope.zone !== 'library' || zoneType === ZoneType.Library)
    })
    .map(({ id }) => id)
}

export async function selectionButtons(
  page: Page,
  prompt: Locator,
  scope: SelectionScope,
  card: string,
  offers?: Locator,
): Promise<Locator> {
  const name = card.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // A direct battlefield pick includes combat stats and keywords in the
  // accessible name. Scope to actual offered, toggleable cards by identity.
  const label = new RegExp('^' + name + '(?:$|, | · )', 'i')
  const matching = prompt.getByRole('button', { name: label }).and(page.locator('[aria-pressed]'))
  const named = (offers ? matching.and(offers) : matching).filter({ visible: true })
  await expect(named.first()).toBeVisible({ timeout: 20_000 })
  const { board, options } = await selectionContext(page, named)
  const ids = selectionInstanceIds(board, scope, card, options)
  if (ids.length === 0) {
    const detail = `${scope.side} ${scope.zone} card ${JSON.stringify(card)}`
    if (options.every(({ id }) => id <= 0 || Number.isNaN(id))) {
      throw new Error(
        `Unsupported browser selection scope for ${detail}: choice has no card instance id`,
      )
    }
    if (scope.zone === 'library' && options.every(({ zoneType }) => !zoneType)) {
      throw new Error(
        `Unsupported browser selection scope for ${detail}: choice has no zone identity`,
      )
    }
    throw new Error(`Browser selection scope mismatch: no offered ${detail}`)
  }
  return named.and(page.locator(ids.map((id) => `[data-instance-id="${id}"]`).join(', ')))
}

async function selectionContext(page: Page, named: Locator) {
  const options = await named.evaluateAll((buttons) =>
    buttons.map((button) => ({
      id: Number(button.getAttribute('data-instance-id')),
      zoneType: Number(button.getAttribute('data-zone-type')),
    })),
  )
  const board: SelectionBoard = await page.evaluate(async () => {
    const path = '/src/engine/runtime/gre-store.ts'
    const { greStore } = (await import(path)) as { greStore: GreStore }
    return greStore.snapshot()
  })
  return { board, options }
}

// Declining is still a decision about a particular player's zone.
export async function requireSelectionDomain(page: Page, offers: Locator, scope: SelectionScope) {
  const choices = offers.and(page.locator('[data-instance-id]')).filter({ visible: true })
  const { board, options } = await selectionContext(page, choices)
  if (!selectionInstanceIds(board, scope, null, options).length) {
    throw new Error(`No offered ${scope.side} ${scope.zone} cards to decline`)
  }
}
