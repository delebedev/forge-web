import { useEffect, useState } from 'react'
import type { DraftCard } from '@shared/api/contracts'
import { DraftWorkspace, type DraftWorkspaceProps } from './DraftWorkspace'

export function DraftPickControls({
  onPick,
  onClearError,
  ...draft
}: Omit<
  DraftWorkspaceProps,
  'onPick' | 'sideboard' | 'onToggleSideboard' | 'autoPicking' | 'onAutoPick'
> & {
  onPick: (name: string, toSideboard?: boolean) => void
  onClearError: () => void
}) {
  const [autoPicking, setAutoPicking] = useState(false)

  const [sideboard, setSideboard] = useState(false)

  // Wait for the preceding pick before accepting the next recommendation.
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
      onPick(draft.recommendation)
    }
  }, [autoPicking, draft.error, draft.pack, draft.picking, draft.recommendation, onPick])

  function handlePick(card: DraftCard): void {
    if (draft.picking) {
      return
    }
    onPick(card.name, sideboard)
  }

  function toggleAutoPick(): void {
    if (!autoPicking) {
      onClearError()
    }
    setAutoPicking(!autoPicking)
  }

  return (
    <DraftWorkspace
      {...draft}
      autoPicking={autoPicking}
      onPick={handlePick}
      sideboard={sideboard}
      onToggleSideboard={() => setSideboard(!sideboard)}
      onAutoPick={draft.recommendation ? toggleAutoPick : undefined}
    />
  )
}
