import { featureGates } from '@shared/release/feature-gates'
import { liveRelease } from '@shared/release/live-release'

/** Moves a start in a tab on an older release onto the live release, before it asks for engine files. */
export type ReleaseGate = {
  /** `game` is the start's `statsId`. */
  reloadBeforeStart(game?: string): Promise<boolean> | boolean
  reload(asked?: boolean): boolean
  readonly reloading?: boolean
  mayReadSaveFrom?(writer?: string): boolean
}

/** A start asks for the live release and for stopped features at once, so it waits only for the slower. */
export const gameStartCheck: ReleaseGate = {
  async reloadBeforeStart(game) {
    const [older] = await Promise.all([
      liveRelease.reloadBeforeStart(),
      featureGates.beforeGame(game),
    ])
    return older
  },
  reload: (asked) => liveRelease.reload(asked),
  get reloading() {
    return liveRelease.reloading
  },
  mayReadSaveFrom: (writer) => liveRelease.mayReadSaveFrom(writer),
}
