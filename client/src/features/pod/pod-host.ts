import {
  PodViewsSchema,
  type PodCheckpoint,
  type PodCommand,
  type PodState,
  type PodView,
} from '@contract/pod-wire'
import { BrowserEngine, BrowserEngineFailure } from '@engine/worker/browser-engine'
import { sha256Hex } from '@engine/worker/release-asset'
import { newSeed } from '@features/limited/course'

type Engine = Pick<BrowserEngine, 'catalogVersion' | 'releaseId' | 'limited' | 'dispose'>
type Commit = Extract<PodCommand, { type: 'commit' }>

export class DraftEngineChanged extends Error {}

function digest(views: PodView[]): Promise<string> {
  return sha256Hex(new TextEncoder().encode(JSON.stringify(views)))
}

/**
 * Produce a candidate revision. Only the relay's echo makes it visible to players.
 * A new page can do the same work if the host leaves before sending the result.
 */
export class PodHost {
  private engine?: Engine

  private readonly create: () => Engine

  constructor(create: () => Engine = () => new BrowserEngine(() => {})) {
    this.create = create
  }

  async open(state: PodState, packSets: PodCheckpoint['packSets']): Promise<Commit> {
    if (
      state.you !== state.host ||
      state.view ||
      state.people.length < 2 ||
      state.people.some((p) => !p.connected)
    ) {
      throw new Error('Wait for at least two people and all players to connect.')
    }
    const engine = (this.engine ??= this.create())
    const catalogVersion = await engine.catalogVersion()
    return this.run(engine, state.revision, {
      catalogVersion,
      releaseId: engine.releaseId,
      seed: newSeed(),
      humans: state.people.map((p) => p.seat),
      packSets,
      picks: [],
    })
  }

  async advance(state: PodState): Promise<Commit> {
    if (state.you !== state.host || !state.recovery?.pending.length) {
      throw new Error('There are no picks to resolve.')
    }
    const { checkpoint, pending } = state.recovery
    const engine = (this.engine ??= this.create())
    const catalogVersion = await engine.catalogVersion()
    const { releaseId } = engine
    const current = { ...checkpoint, catalogVersion, releaseId }
    if (
      (catalogVersion !== checkpoint.catalogVersion || releaseId !== checkpoint.releaseId) &&
      !(await this.rebuilds(engine, current))
    ) {
      throw new DraftEngineChanged('The engine changed during the draft.')
    }
    return this.run(engine, state.revision, {
      ...current,
      picks: [...checkpoint.picks, ...pending],
    })
  }

  /** Whether another engine gives every player the view they have now. Packs they do not hold may differ. */
  private async rebuilds(engine: Engine, checkpoint: PodCheckpoint): Promise<boolean> {
    if (!checkpoint.viewsDigest) {
      return false
    }
    try {
      return (await digest(await this.replay(engine, checkpoint))) === checkpoint.viewsDigest
    } catch (error) {
      if (
        error instanceof BrowserEngineFailure &&
        error.diagnostic.kind === 'command-error' &&
        !error.diagnostic.engineTrapped
      ) {
        return false
      }
      // An engine that crashed or timed out says nothing about the views. The host can try again.
      throw error
    }
  }

  private async run(engine: Engine, revision: number, checkpoint: PodCheckpoint): Promise<Commit> {
    const views = await this.replay(engine, checkpoint)
    const viewsDigest = await digest(views)
    return { type: 'commit', revision, checkpoint: { ...checkpoint, viewsDigest }, views }
  }

  private async replay(engine: Engine, checkpoint: PodCheckpoint): Promise<PodView[]> {
    const { catalogVersion, seed, packSets, humans, picks } = checkpoint
    const result = await engine.limited('draft-pod', {
      catalogVersion,
      seed,
      packSets,
      humans,
      picks,
    })
    return PodViewsSchema.parse(result)
  }

  dispose() {
    this.engine?.dispose()
    this.engine = undefined
  }
}
