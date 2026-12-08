import {
  AutoPassOption,
  SettingScope,
  SettingStatus,
  StopType,
  type SettingsMessage,
} from '@engine/generated/gre'

export type StepKey = string
export type StopScope = 'self' | 'opponent'

export const STOP_TYPES: Record<string, StopType> = {
  upkeep: StopType.UpkeepStep,
  draw: StopType.DrawStep,
  main1: StopType.PrecombatMainPhase,
  begincombat: StopType.BeginCombatStep,
  declareattack: StopType.DeclareAttackersStep,
  declareblock: StopType.DeclareBlockersStep,
  firststrike: StopType.FirstStrikeDamageStep,
  combatdamage: StopType.CombatDamageStep,
  endcombat: StopType.EndCombatStep,
  main2: StopType.PostcombatMainPhase,
  end: StopType.EndStep,
}

// StopType values are protocol identities, independent of presentation order.
const STOP_KEYS: Record<number, string> = {
  [StopType.UpkeepStep]: 'upkeep',
  [StopType.DrawStep]: 'draw',
  [StopType.PrecombatMainPhase]: 'main1',
  [StopType.BeginCombatStep]: 'begincombat',
  [StopType.DeclareAttackersStep]: 'declareattack',
  [StopType.DeclareBlockersStep]: 'declareblock',
  [StopType.CombatDamageStep]: 'combatdamage',
  [StopType.EndCombatStep]: 'endcombat',
  [StopType.PostcombatMainPhase]: 'main2',
  [StopType.EndStep]: 'end',
  [StopType.FirstStrikeDamageStep]: 'firststrike',
}

export function stepKey(phaseName: string, stepName: string): StepKey {
  return (stepName && stepName !== '-' ? stepName : phaseName).trim().toLowerCase()
}

/** Only explicit transient stops are highlighted as player commitments. */
export function stopsOf(settings: SettingsMessage): Set<StepKey> {
  const stops = new Set<StepKey>()
  for (const raw of settings.transientStops ?? []) {
    if (raw.status !== SettingStatus.Set) {
      continue
    }
    const key = STOP_KEYS[raw.stopType ?? 0]
    if (!key) {
      continue
    }
    const scope = raw.appliesTo
    if (scope === SettingScope.AnyPlayer || scope === SettingScope.Team) {
      stops.add(`self:${key}`)
    }
    if (scope === SettingScope.AnyPlayer || scope === SettingScope.Opponents) {
      stops.add(`opponent:${key}`)
    }
  }
  return stops
}

export function fullControlOf(settings: SettingsMessage): boolean {
  return settings.autoPassOption === AutoPassOption.FullControl
}

const YIELDING_OPTIONS: readonly (AutoPassOption | undefined)[] = [
  AutoPassOption.Turn,
  AutoPassOption.UnlessAction,
  AutoPassOption.EndStep,
  AutoPassOption.UnlessOpponentAction,
  AutoPassOption.ResolveAll,
]

export function yieldingOf(settings: SettingsMessage): boolean {
  return (
    YIELDING_OPTIONS.includes(settings.autoPassOption) ||
    settings.stackAutoPassOption === AutoPassOption.ResolveAll
  )
}
