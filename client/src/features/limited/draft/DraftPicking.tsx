/**
 * Container for the active draft-pack screen. Reads `draftStore` for the
 * live pack/pool and owns the pausable auto-pick loop. The
 * store-free workspace owns presentation state.
 */

import { useEffect, useState } from 'react'
import type { DraftCard, SealedSet } from '@shared/api/contracts'
import { draftStore } from '@features/limited/draft-store'
import { useDraftSnapshot } from '../limited-stores'
import { DraftWorkspace } from './DraftWorkspace'

export function DraftPicking({ set }: { set?: SealedSet }) {
  const draft = useDraftSnapshot()

  const [autoPicking, setAutoPicking] = useState(false)

  const [sideboard, setSideboard] = useState(false)

  // Wait for the preceding save before accepting the next recommendation.
  useEffect(() => {
    if (
      draft.error ||
      !draft.recommendation ||
      !draft.pack.some((card) => card.name === draft.recommendation)
    ) {
      setAutoPicking(false)
      return
    }
    if (autoPicking && !draft.picking) {
      void draftStore.pickCard(draft.recommendation)
    }
  }, [autoPicking, draft.error, draft.pack, draft.picking, draft.recommendation])

  function handlePick(card: DraftCard): void {
    if (draft.picking) {
      return
    }
    void draftStore.pickCard(card.name, sideboard)
  }

  function toggleAutoPick(): void {
    if (!autoPicking) {
      draftStore.setError(null)
    }
    setAutoPicking(!autoPicking)
  }

  return (
    <DraftWorkspace
      pack={draft.pack}
      pool={draft.pool}
      round={draft.round}
      pick={draft.pick}
      picking={draft.picking}
      error={draft.error}
      autoPicking={autoPicking}
      onPick={handlePick}
      onLeave={() => draftStore.reset()}
      set={set}
      sidePicks={draft.sidePicks}
      sideboard={sideboard}
      onToggleSideboard={() => setSideboard(!sideboard)}
      recommendation={draft.recommendation}
      onAutoPick={draft.recommendation ? toggleAutoPick : undefined}
    />
  )
}
