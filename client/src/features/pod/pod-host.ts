import {
  PodViewsSchema,
  type PodCheckpoint,
  type PodCommand,
  type PodState,
} from '@contract/pod-wire'
import { BrowserEngine } from '@engine/worker/browser-engine'
import { newSeed } from '@features/limited/course'

type Engine = Pick<BrowserEngine, 'catalogVersion' | 'releaseId' | 'limited' | 'dispose'>
type Commit = Extract<PodCommand, { type: 'commit' }>

export class DraftEngineChanged extends Error {}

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
    const catalog = await engine.catalogVersion()
    if (catalog !== checkpoint.catalogVersion || engine.releaseId !== checkpoint.releaseId) {
      throw new DraftEngineChanged('The engine changed during the draft.')
    }
    return this.run(engine, state.revision, {
      ...checkpoint,
      picks: [...checkpoint.picks, ...pending],
    })
  }

  private async run(engine: Engine, revision: number, checkpoint: PodCheckpoint): Promise<Commit> {
    const { catalogVersion, seed, packSets, humans, picks } = checkpoint
    const result = await engine.limited('draft-pod', {
      catalogVersion,
      seed,
      packSets,
      humans,
      picks,
    })
    return { type: 'commit', revision, checkpoint, views: PodViewsSchema.parse(result) }
  }

  dispose() {
    this.engine?.dispose()
    this.engine = undefined
  }
}
