import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { useState } from 'react'
import { readPodDeck } from '@contract/limited-deck'
import type { TableDeck } from '@contract/table-wire'
import { useCardIndex } from '@features/decks/use-card-index'
import { LimitedDeckBuilder } from '@features/limited/LimitedDeckBuilder'
import { privateBuildError, type podBuild } from '@features/limited/private-limited-build'
import { Button } from '@shared/ui/Button'
import { usePodCards } from './pod-cards'
import { POD_DECK_NAME, podTableDeck, restorePodDeck } from './pod-deck'
import type { PodScreenProps } from './pod-screen'

export function PodBuilder({
  state,
  connected,
  onCancel,
  onLeave,
  onSubmit,
  keeper,
}: PodScreenProps & {
  onCancel?: () => void
  onSubmit: (deck: TableDeck) => void
  keeper: ReturnType<typeof podBuild>
}) {
  const { index, failed } = useCardIndex()
  const { view, deck } = state
  const [problem, setProblem] = useState<string | null>(null)
  const pool = usePodCards(view?.pool, index)
  const back = onCancel ?? onLeave
  const backLabel = onCancel ? 'Cancel editing' : 'Leave draft'

  const savedRows = keeper.value()
  const savedBuild = !savedRows && deck ? restorePodDeck(deck, pool) : undefined
  const invalid = Boolean(deck && !savedBuild && !savedRows)
  if (view?.complete && !index && !failed) {
    return <LoadingStatus title="Loading your pool" action={{ label: backLabel, onClick: back }} />
  }
  if (!view?.complete || invalid) {
    return (
      <section aria-label="Draft deck">
        {invalid ? (
          <p role="alert">Couldn’t open your draft deck.</p>
        ) : (
          <p role="status">Waiting for the draft to finish…</p>
        )}
        <Button variant="secondary" onClick={back}>
          {backLabel}
        </Button>
      </section>
    )
  }

  return (
    <LimitedDeckBuilder
      pool={pool}
      initialSide="mainboard"
      sidePicks={view.sidePicks}
      savedBuild={savedBuild}
      savedRows={savedRows}
      error={connected ? problem : 'Reconnecting to the draft…'}
      onBack={back}
      backLabel={backLabel}
      submitLabel="Use this deck"
      onEdit={async (rows) => {
        const result = await keeper.save(rows)
        setProblem(privateBuildError(result))
        return result !== 'conflict'
      }}
      onSubmit={(mainboard, sideboard) => {
        if (!keeper.isCurrent()) {
          setProblem(privateBuildError('conflict'))
          return
        }
        const next = podTableDeck(deck?.name ?? POD_DECK_NAME, mainboard, sideboard)
        if (!next || !readPodDeck(next.list, view.pool)) {
          setProblem(
            'Use at least 40 cards from your picks and basic lands. Check your sideboard for extra copies.',
          )
        } else if (connected) {
          setProblem(null)
          onSubmit(next)
        }
      }}
    />
  )
}
