/**
 * Connects the solo draft store to the draft controls.
 */

import type { SealedSet } from '@shared/api/contracts'
import { draftStore } from '@features/limited/draft-store'
import { useDraftSnapshot } from '../limited-stores'
import { DraftPickControls } from './DraftPickControls'

function pickCard(name: string, toSideboard?: boolean): void {
  void draftStore.pickCard(name, toSideboard)
}

export function DraftPicking({ set }: { set?: SealedSet }) {
  const draft = useDraftSnapshot()

  return (
    <DraftPickControls
      {...draft}
      set={set}
      onPick={pickCard}
      onLeave={() => draftStore.reset()}
      onClearError={() => draftStore.setError(null)}
    />
  )
}
