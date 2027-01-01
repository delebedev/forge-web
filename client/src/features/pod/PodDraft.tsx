import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { STILL_DOWNLOADING } from '@engine/worker/browser-runtime'
import { useState } from 'react'
import type { PodPick } from '@contract/pod-wire'
import { useCardIndex } from '@features/decks/use-card-index'
import { DraftWorkspace } from '@features/limited/draft/DraftWorkspace'
import type { DraftCard } from '@shared/api/contracts'
import { Button } from '@shared/ui/Button'
import { usePodCards } from './pod-cards'
import type { PodScreenProps } from './pod-screen'
import styles from './PodDraft.module.css'

function activeOffer(state: PodScreenProps['state'], connected: boolean) {
  const view = state.view
  return connected && !state.submitted && view && view.packId != null && !view.complete
    ? view
    : null
}

export function pickFromOffer(
  state: PodScreenProps['state'],
  connected: boolean,
  slot: number,
  card: string,
  sideboard: boolean,
): PodPick | undefined {
  const offer = activeOffer(state, connected)
  if (offer?.packId == null || offer.pack[slot] !== card) {
    return
  }
  return { turn: offer.turn, packId: offer.packId, slot, card, sideboard }
}

type DraftStatus = { downloadWaiting?: boolean | undefined }

function PodDraftStatus({
  state,
  connected,
  downloadWaiting,
}: Pick<PodScreenProps, 'state' | 'connected'> & DraftStatus) {
  const friends = state.people.filter((person) => person.seat !== state.you)
  const choosing = friends
    .filter((person) => person.connected && !person.waiting)
    .map((person) => person.name)
  const away = friends.filter((person) => !person.connected).map((person) => person.name)
  let status = 'Waiting for a pack'
  if (!connected) {
    status = 'Reconnecting to the draft…'
  } else if (downloadWaiting) {
    status = STILL_DOWNLOADING
  } else if (state.submitted) {
    status = 'Submitting your pick…'
  } else if (activeOffer(state, connected)) {
    status = 'Pick a card'
  }

  return (
    <div className={styles.status} role="status">
      <strong>{status}</strong>
      {choosing.length > 0 && <span>Still picking: {choosing.join(', ')}</span>}
      {away.length > 0 && <span>Disconnected: {away.join(', ')}</span>}
    </div>
  )
}

export function PodDraft({
  state,
  connected,
  downloadWaiting,
  send,
  onLeave,
}: PodScreenProps & DraftStatus) {
  const { index, failed } = useCardIndex()
  const [sideboard, setSideboard] = useState(false)
  const { view } = state
  const pack = usePodCards(view?.pack, index)
  const pool = usePodCards(view?.pool, index)
  const set = index?.sets.find(({ code }) => view && code === state.packSets?.[view.round])

  function pick(card: DraftCard) {
    // Workspace sorting keeps the card objects intact. Use the original pack slot.
    const choice = pickFromOffer(state, connected, pack.indexOf(card), card.name, sideboard)
    if (choice) {
      send({ type: 'pick', pick: choice })
    }
  }

  // The card index changes the sort order. Keep the first pack still once it is clickable.
  if (view?.pack.length && !index && !failed) {
    return (
      <LoadingStatus
        title="Loading your pack"
        detail={downloadWaiting ? STILL_DOWNLOADING : undefined}
        action={{ label: 'Leave draft', onClick: onLeave }}
      />
    )
  }

  return (
    <section className={styles.screen} aria-label="Shared draft">
      <div className={styles.header}>
        <PodDraftStatus state={state} connected={connected} downloadWaiting={downloadWaiting} />
        <Button size="compact" variant="secondary" onClick={onLeave}>
          Leave draft
        </Button>
      </div>
      {view && (
        <div className={styles.workspace}>
          <DraftWorkspace
            set={set}
            pack={pack}
            pool={pool}
            sidePicks={view.sidePicks}
            sideboard={sideboard}
            onToggleSideboard={() => setSideboard((value) => !value)}
            round={view.round}
            pick={view.pick}
            picking={!activeOffer(state, connected)}
            onPick={pick}
          />
        </div>
      )}
    </section>
  )
}
