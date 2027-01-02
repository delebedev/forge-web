import { cardView } from './gre-card-view'
import { CardType, GameObjectType, Visibility, ZoneType } from '../generated/gre'
import { effectView } from './emblem-projection'
import type { GreTables } from './gre-tables'
import type { CardMeta, CardView } from './gre-view-types'

export type PendingEffect = { source: CardView; label: string; count: number }

// The browser catalog can omit the text of these built-in ability definitions.
const WARP_DELAYED_TRIGGER = 372

// A holder lives independently of its creator. A live ability can inherit the
// same annotation when it fires, but then belongs exclusively to the stack.
export function pendingEffects(
  tables: GreTables,
  fields: CardView[][],
  metadata: Map<number, CardMeta>,
): PendingEffect[] {
  const effects: PendingEffect[] = []
  for (const holder of tables.objects.values()) {
    if (
      holder.cardTypes?.includes(CardType.Scheme) &&
      holder.visibility === Visibility.Public &&
      !holder.isFacedown &&
      tables.zones.get(holder.zoneId ?? 0)?.type === ZoneType.Command
    ) {
      const source = cardView(holder, [], metadata, undefined, ZoneType.Command)
      if (source) {
        effects.push({ source, label: 'Scheme', count: 1 })
      }
      continue
    }
    if (
      holder.type !== GameObjectType.TriggerHolder ||
      holder.visibility !== Visibility.Public ||
      tables.zones.get(holder.zoneId ?? 0)?.type !== ZoneType.Limbo ||
      (!holder.objectSourceGrpId && !holder.uniqueAbilities?.length)
    ) {
      continue
    }
    const parent = tables.objects.get(holder.parentId ?? 0)
    // Some holders name the keyword instead of the originating card.
    const creator =
      parent?.visibility === Visibility.Public && !parent.isFacedown
        ? metadata.get(parent.grpId ?? 0)
        : undefined
    const source = metadata.get(holder.objectSourceGrpId ?? 0) ?? creator
    const warp = holder.uniqueAbilities?.some((a) => a.grpId === WARP_DELAYED_TRIGGER)
    const view = effectView(holder, source, 'Pending ability', 'Delayed trigger')
    if (warp) {
      view.rulesText ||=
        'At the beginning of the next end step, exile this permanent. You may cast it from exile on a later turn.'
    } else if (!view.rulesText) {
      view.rulesText =
        source?.abilities?.[holder.objectSourceGrpId ?? 0]?.text ||
        (source?.rulesText ? 'Source card\n' + source.rulesText : '')
    }
    effects.push({ source: view, label: warp ? 'Warp' : 'Pending', count: 1 })
  }

  // Self-scoped temporary permanents have no holder. Compress matching
  // tokens on the rail only. Their actual game objects stay independent.
  const groups = new Map<string, PendingEffect>()
  for (const source of fields.flat()) {
    if (!source.temporaryRemoval) {
      continue
    }
    const ability = source.temporaryRemoval.abilityGrpId
    const key =
      source.objectType === GameObjectType.Token
        ? [source.controllerSeatId, source.grpId, source.name, ability].join('/')
        : String(source.instanceId)
    const group = groups.get(key)
    if (group) {
      group.count++
    } else {
      groups.set(key, {
        source,
        label: temporaryRemovalLabel(ability),
        count: 1,
      })
    }
  }
  return effects.concat([...groups.values()])
}

export function temporaryRemovalLabel(abilityGrpId: number | undefined) {
  return abilityGrpId === 192424 ? 'Sacrifice at end step' : 'Temporary'
}
