import type { CardView } from '@engine/state/gre-view-types'
import { GameObjectType } from '@engine/generated/gre'
import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import type { BoardArrow } from '@engine/state/arrow-view'
import { card } from './cards'

export function controllerLabel(
  seatId: number,
  viewerSeatId: number,
  spectator: boolean,
  seats: ReadonlyMap<number, string>,
) {
  return (
    seats.get(seatId) ??
    (seatId === viewerSeatId
      ? spectator
        ? 'Near side'
        : 'You'
      : spectator
        ? 'Far side'
        : 'Opponent')
  )
}

/** An ability without a source card remains a text entry. */
export function isRenderableStackCard(card: CardView): boolean {
  const kind = card.objectType ?? 0
  if (kind === GameObjectType.Ability || kind === GameObjectType.TriggerHolder) {
    return false
  }
  if (kind > 0) {
    return true
  }
  return Boolean(card.artwork || card.typeLine || card.manaCost || card.powerToughness)
}

/**
 * Names the confirmed targets of each stack entry from its TargetSpec arrows,
 * in target-group order. Players read from the viewer's side.
 */
export function stackTargetNames(
  arrows: BoardArrow[],
  cards: CardView[],
  replay = false,
  seats: ReadonlyMap<number, string> = new Map(),
  opponent = replay ? 'Far side' : 'Opponent',
  viewer = replay ? 'Near side' : 'You',
): Map<number, string[]> {
  const names = new Map(cards.map((card) => [String(card.instanceId), card.name]))
  const byEntry = new Map<number, string[]>()
  for (const arrow of arrows) {
    if (arrow.kind !== 'targetSpec') {
      continue
    }
    const name =
      arrow.to === 'self'
        ? viewer
        : arrow.to === 'opponent'
          ? opponent
          : seats.get(Number(arrow.to)) || names.get(arrow.to) || 'Hidden card'
    const entryId = Number(arrow.from)
    byEntry.set(entryId, [...(byEntry.get(entryId) ?? []), name])
  }
  return byEntry
}

/** "Target" or "Targets", as the stack and the opponent's play label the names that follow. */
export function targetLabel(names: readonly string[]): string {
  return names.length === 1 ? 'Target' : 'Targets'
}

/** Only the engine knows the next resolution and which modes were chosen. */
export function stackEntries(
  cards: CardView[],
  viewerSeatId: number,
  targets = new Map<number, string[]>(),
  targeting?: TargetPromptView,
  spectator = false,
  seats: ReadonlyMap<number, string> = new Map(),
) {
  return cards
    .filter((c) => c.objectType !== GameObjectType.TriggerHolder)
    .map((c, i) => {
      const ability = c.objectType === GameObjectType.Ability
      const source = card(c.sourceCard ?? c)
      const emblem = ability && c.sourceCard?.objectType === GameObjectType.Emblem
      const mine = c.controllerSeatId === viewerSeatId
      const active = targeting?.source?.instanceId === c.instanceId ? targeting : undefined
      const modes =
        c.abilityModes
          ?.filter(
            (m) =>
              c.targetedModeGrpIds?.includes(m.grpId) ||
              active?.targetingAbilityGrpIds?.includes(m.grpId),
          )
          .map((m) => 'Chosen mode: ' + m.text) ?? []
      const names = targets.get(c.instanceId)
      const target = names?.length ? targetLabel(names) + ': ' + names.join(', ') : ''
      // A trigger can also name its own permanent alongside the event.
      // The face identifies that permanent. Point back to the distinct cause.
      const causes = (c.triggeredBy ?? []).filter(
        (item, _, all) => all.length === 1 || item.instanceId !== c.sourceCard?.instanceId,
      )
      // Keep a self-trigger's arrow without repeating its own name on the face.
      const cause =
        causes.length && causes[0]?.instanceId !== c.sourceCard?.instanceId
          ? 'Triggered by ' + causes.map((item) => item.name).join(', ')
          : ''
      const damage = c.predictedDamage == null ? '' : 'Estimated damage: ' + c.predictedDamage
      const detail = [...modes, damage, cause, target].filter(Boolean).join(' · ')
      const label = ability ? c.rulesText || 'Ability' : c.name
      const activeEffect = active?.activeEffect
      const effect = modes.join('\n') || activeEffect || (ability ? c.rulesText : source.text)
      const owner = controllerLabel(c.controllerSeatId, viewerSeatId, spectator, seats)
      const order = i === 0 ? 'Resolves next' : 'Stack position ' + (i + 1)
      const context = [
        order,
        owner,
        c.copy ? 'Copy' : '',
        emblem ? 'Emblem ability' : '',
        (!modes.length && activeEffect) || (ability ? label : ''),
        detail,
      ]
        .filter(Boolean)
        .join(' · ')
      return {
        id: c.instanceId,
        pending: !!(c.detailsPending || source.view.detailsPending),
        source,
        mine,
        owner,
        /** Who controls it, where the board knows players by name. */
        player: undefined as string | undefined,
        seat: seats.size && owner !== 'You' ? 'Seat ' + c.controllerSeatId : undefined,
        ability,
        emblem,
        copy: !!c.copy,
        detail,
        label,
        context,
        caption: [source.name, context, !ability && !modes.length && !activeEffect && effect]
          .filter(Boolean)
          .join(' · '),
        effect,
        causes,
        damage,
        cause,
        target,
        hasFace: isRenderableStackCard(c) || !!c.sourceCard,
      }
    })
}
