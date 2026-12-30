import { isDeepStrictEqual } from 'node:util'
import type {
  PodCheckpoint,
  PodChoice,
  PodCommand,
  PodPick,
  PodView,
} from '../../contract/pod-wire.ts'

export interface Draft {
  checkpoint: PodCheckpoint
  views: Map<number, PodView>
  pending: PodChoice[]
}

type Commit = Extract<PodCommand, { type: 'commit' }>

export function acceptCheckpoint(
  { checkpoint, views }: Commit,
  seats: number[],
  current: Draft | null,
): Draft | null {
  if (
    !isDeepStrictEqual(
      [...checkpoint.humans].sort((a, b) => a - b),
      seats,
    )
  ) {
    return null
  }
  const bySeat = new Map(views.map((view) => [view.seat, view]))
  if (views.length !== seats.length || seats.some((seat) => !bySeat.has(seat))) {
    return null
  }
  if (current === null) {
    return checkpoint.picks.length === 0 ? { checkpoint, views: bySeat, pending: [] } : null
  }
  const { picks: before, viewsDigest } = current.checkpoint
  const { picks } = checkpoint
  // The host compares the digest before it goes on with another engine. Without one, the engine is fixed.
  const setup = (from: PodCheckpoint) => ({
    ...from,
    picks: [],
    viewsDigest: undefined,
    ...(viewsDigest !== undefined && { releaseId: '', catalogVersion: '' }),
  })
  const added = picks.length - before.length
  if (
    added < 1 ||
    added > current.pending.length ||
    !isDeepStrictEqual(setup(current.checkpoint), setup(checkpoint)) ||
    !isDeepStrictEqual(picks.slice(0, before.length), before) ||
    !isDeepStrictEqual(picks.slice(before.length), current.pending.slice(0, added))
  ) {
    return null
  }
  return { checkpoint, views: bySeat, pending: current.pending.slice(added) }
}

export function recordPick(draft: Draft, seat: number, pick: PodPick): boolean {
  const view = draft.views.get(seat)
  if (
    view === undefined ||
    view.complete ||
    view.turn !== pick.turn ||
    view.packId !== pick.packId ||
    view.pack[pick.slot] !== pick.card ||
    draft.pending.some((choice) => choice.seat === seat) ||
    draft.checkpoint.picks.some((choice) => choice.seat === seat && choice.turn === pick.turn)
  ) {
    return false
  }
  draft.pending.push({ ...pick, seat })
  return true
}
