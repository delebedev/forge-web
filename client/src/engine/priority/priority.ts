import { type GreStore, greStore } from '@engine/runtime/gre-store'
import {
  DEFAULT_STOPS,
  fullControlOf,
  stopsOf,
  STOP_TYPES,
  yieldingOf,
  type StepKey,
} from './priority-policy'
import { AutoPassOption, SettingScope, SettingStatus } from '@engine/generated/gre'

export type PriorityUiState = {
  defaultStops: ReadonlySet<StepKey>
  stops: Set<StepKey>
  fullControl: boolean
  passing: boolean
}

/** Translates player controls into runtime settings; the engine owns progression. */
export class PriorityController {
  private readonly store: GreStore
  private fullControlIntent = false
  private restoreAfterYield = false
  private yieldAcknowledged = false
  private requestedFullControl: boolean | null = null
  private matchId: string

  constructor(store: GreStore = greStore) {
    this.store = store
    this.matchId = store.currentMatchId
    store.wantsFullControl = () => this.fullControlIntent
    this.store.subscribe(() => this.reconcileFullControl())
    this.reconcileFullControl()
  }

  uiSnapshot(): PriorityUiState {
    return {
      defaultStops: DEFAULT_STOPS,
      stops: stopsOf(this.store.prioritySettings),
      fullControl: this.fullControlIntent,
      passing: this.passing,
    }
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener)
  }

  get passing(): boolean {
    return yieldingOf(this.store.prioritySettings)
  }

  async toggleStop(key: StepKey): Promise<void> {
    const generation = this.store.sessionGeneration
    const [scope, step] = key.split(':')
    const stopType = step && STOP_TYPES[step]
    if (!stopType || (scope !== 'self' && scope !== 'opponent')) {
      return
    }
    await this.store.setPrioritySettings(
      {
        stops: [
          {
            stopType,
            appliesTo: scope === 'self' ? SettingScope.Team : SettingScope.Opponents,
            status: stopsOf(this.store.prioritySettings).has(key)
              ? SettingStatus.Clear
              : SettingStatus.Set,
          },
        ],
      },
      generation,
    )
  }

  async resetStops(scope: 'self' | 'opponent'): Promise<void> {
    const { stops, defaultStops } = this.uiSnapshot()
    const changes = Object.entries(STOP_TYPES).flatMap(([step, stopType]) => {
      const key = scope + ':' + step
      if (stops.has(key) === defaultStops.has(key)) {
        return []
      }
      return [
        {
          stopType,
          appliesTo: scope === 'self' ? SettingScope.Team : SettingScope.Opponents,
          status: defaultStops.has(key) ? SettingStatus.Set : SettingStatus.Clear,
        },
      ]
    })
    if (changes.length) {
      await this.store.setPrioritySettings({ stops: changes }, this.store.sessionGeneration)
    }
  }

  async setFullControl(enabled: boolean): Promise<void> {
    const generation = this.store.sessionGeneration
    this.fullControlIntent = enabled
    this.restoreAfterYield = false
    this.yieldAcknowledged = false
    this.requestedFullControl = enabled
    const sent = await this.store.setPrioritySettings(
      {
        autoPassOption: enabled ? AutoPassOption.FullControl : AutoPassOption.Clear,
        stackAutoPassOption: AutoPassOption.Clear,
      },
      generation,
    )
    if (!sent && this.requestedFullControl === enabled) {
      this.requestedFullControl = null
      this.fullControlIntent = fullControlOf(this.store.prioritySettings)
    }
  }

  async cancelYield(): Promise<void> {
    if (this.fullControlIntent) {
      await this.setFullControl(true)
      return
    }
    const generation = this.store.sessionGeneration
    const clear = AutoPassOption.Clear
    await this.store.setPrioritySettings(
      { autoPassOption: clear, stackAutoPassOption: clear },
      generation,
    )
  }

  async passToEndOfTurn(): Promise<void> {
    this.rememberFullControlAcrossYield()
    const generation = this.store.sessionGeneration
    const sent = await this.store.setPrioritySettings(
      {
        autoPassOption: AutoPassOption.UnlessOpponentAction,
        stackAutoPassOption: AutoPassOption.Clear,
      },
      generation,
    )
    if (sent) {
      await this.store.passPriority(generation)
    }
  }

  async resolveAll(): Promise<void> {
    this.rememberFullControlAcrossYield()
    const generation = this.store.sessionGeneration
    const sent = await this.store.setPrioritySettings(
      {
        autoPassOption: AutoPassOption.Clear,
        stackAutoPassOption: AutoPassOption.ResolveAll,
      },
      generation,
    )
    if (sent) {
      await this.store.passPriority(generation)
    }
  }

  private rememberFullControlAcrossYield(): void {
    if (!this.fullControlIntent && !fullControlOf(this.store.prioritySettings)) {
      return
    }
    this.fullControlIntent = true
    this.restoreAfterYield = true
    this.yieldAcknowledged = false
    this.requestedFullControl = null
  }

  private reconcileFullControl(): void {
    if (this.matchId !== this.store.currentMatchId) {
      this.matchId = this.store.currentMatchId
      this.fullControlIntent = false
      this.restoreAfterYield = false
      this.yieldAcknowledged = false
      this.requestedFullControl = null
    }
    if (Object.keys(this.store.prioritySettings).length === 0) {
      return
    }
    const acknowledged = fullControlOf(this.store.prioritySettings)
    if (this.requestedFullControl != null) {
      if (acknowledged === this.requestedFullControl) {
        this.requestedFullControl = null
      } else {
        return
      }
    }
    if (!this.restoreAfterYield) {
      this.fullControlIntent = acknowledged
      return
    }
    if (yieldingOf(this.store.prioritySettings)) {
      this.yieldAcknowledged = true
      return
    }
    if (!this.yieldAcknowledged) {
      return
    }
    this.restoreAfterYield = false
    this.yieldAcknowledged = false
    if (!acknowledged) {
      void this.setFullControl(true)
    }
  }
}

export const priority = new PriorityController()
