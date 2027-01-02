import { HostingNote } from '@shared/ui/HostingNote'
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { STILL_DOWNLOADING } from '@engine/worker/browser-runtime'
import { useState } from 'react'
import { POD_SIZE } from '@contract/pod-wire'
import { TableNameSchema } from '@contract/table-wire'
import { useCardIndex } from '@features/decks/use-card-index'
import { useBoosterLineup } from '@features/limited/use-booster-lineup'
import { SetPicker } from '@features/limited/SetPicker'
import { Button } from '@shared/ui/Button'
import { InviteLink } from '@shared/ui/InviteLink'
import { RenameForm } from '@shared/ui/RenameForm'
import type { PodLobbyProps } from './pod-screen'
import styles from './PodLobby.module.css'

const SEATS = Array.from({ length: POD_SIZE }, (_, index) => index)

function BoosterLineup({
  canStart,
  busy,
  downloadWaiting,
  start,
}: Pick<PodLobbyProps, 'busy' | 'downloadWaiting' | 'start'> & { canStart: boolean }) {
  const { index, failed, retry } = useCardIndex()
  const sets = index?.sets ?? []
  const defaultCode = sets.find(({ code }) => code === 'FDN')?.code ?? sets[0]?.code ?? ''
  const { packSets, chooseSet } = useBoosterLineup(defaultCode)

  if (busy) {
    return (
      <LoadingStatus
        title="Opening boosters"
        detail={downloadWaiting ? STILL_DOWNLOADING : undefined}
      />
    )
  }

  return (
    <section aria-label="Booster lineup">
      {failed ? (
        <p role="alert">
          Couldn’t load the set catalog.{' '}
          <Button variant="secondary" onClick={retry}>
            Try again
          </Button>
        </p>
      ) : index && !sets.length ? (
        <p role="alert">No draft sets are available.</p>
      ) : (
        <SetPicker
          sets={sets}
          selectedCode={packSets[0]}
          loading={!index}
          draftPacks={packSets}
          onSelect={chooseSet}
        >
          <Button disabled={!canStart || !packSets[0]} onClick={() => start(packSets)}>
            Start draft
          </Button>
        </SetPicker>
      )}
    </section>
  )
}

export function PodLobby({
  state,
  send,
  invite,
  connected,
  busy,
  downloadWaiting,
  start,
  onLeave,
}: PodLobbyProps) {
  const [renaming, setRenaming] = useState(false)
  const [swapFrom, setSwapFrom] = useState<number>()
  const { people, you, host } = state
  const isHost = you === host
  const self = people.find(({ seat }) => seat === you)
  const hostName = people.find(({ seat }) => seat === host)?.name ?? 'the host'
  const canChange = Boolean(connected && self && !busy)
  const away = people.find(({ connected }) => !connected)
  const source = people.find(({ seat }) => seat === swapFrom)
  const canStart = canChange && people.length >= 2 && !away

  function swap(to: number) {
    if (!source) {
      setSwapFrom(to)
      return
    }
    if (source.seat !== to) {
      send({ type: 'swap', from: source.seat, to })
    }
    setSwapFrom(undefined)
  }

  return (
    <section className={styles.lobby} aria-label="Draft lobby">
      <header className={styles.header}>
        <h1>Draft together</h1>
        <div className={styles.actions}>
          {invite && <InviteLink key={invite} kind="pod" link={invite} />}
          <Button variant="secondary" onClick={onLeave}>
            {isHost && self ? 'Close pod' : 'Leave pod'}
          </Button>
        </div>
      </header>
      {!self ? (
        <LoadingStatus title="Connecting to the draft pod" />
      ) : (
        <div className={styles.layout}>
          <div className={styles.roster}>
            <div className={styles.rosterHeading}>
              <h2>Seating order</h2>
              {!renaming && (
                <Button
                  variant="secondary"
                  size="compact"
                  disabled={!canChange}
                  onClick={() => setRenaming(true)}
                >
                  Change name
                </Button>
              )}
            </div>
            {renaming && canChange && (
              <RenameForm
                name={self.name}
                label="Your name"
                maxLength={TableNameSchema.maxLength ?? undefined}
                valid={(draft) => TableNameSchema.safeParse(draft).data ?? null}
                onSave={(name) => send({ type: 'name', name })}
                onClose={() => setRenaming(false)}
              />
            )}
            <p>
              {people.length} {people.length === 1 ? 'player' : 'players'} ·{' '}
              {POD_SIZE - people.length} {POD_SIZE - people.length === 1 ? 'bot' : 'bots'}
            </p>
            <ol className={styles.seats} aria-label="Draft seats">
              {SEATS.map((seat) => {
                const person = people.find((entry) => entry.seat === seat)
                return (
                  <li key={seat} className={styles.seat} data-bot={!person || undefined}>
                    <span className={styles.number}>{seat + 1}</span>
                    <div className={styles.who}>
                      <strong>
                        {person?.name ?? 'Bot'}
                        {seat === you && ' (you)'}
                      </strong>
                      {person && (
                        <small data-away={!person.connected || undefined}>
                          {seat === host && 'Host · '}
                          {person.connected ? 'Online' : 'Disconnected'}
                        </small>
                      )}
                    </div>
                    {isHost && (
                      <div className={styles.actions}>
                        {(source || person) && (
                          <Button
                            variant="secondary"
                            size="compact"
                            disabled={!canChange}
                            aria-label={
                              !source
                                ? `Move ${person?.name} from seat ${seat + 1}`
                                : source.seat === seat
                                  ? 'Cancel seat swap'
                                  : `Swap with seat ${seat + 1}`
                            }
                            onClick={() => swap(seat)}
                          >
                            {!source ? 'Move' : source.seat === seat ? 'Cancel' : 'Swap here'}
                          </Button>
                        )}
                        {person && seat !== host && !source && (
                          <Button
                            variant="secondary"
                            size="compact"
                            disabled={!canChange}
                            aria-label={`Remove ${person.name} from seat ${seat + 1}`}
                            onClick={() => send({ type: 'remove', seat })}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>
            <p role="status">{source ? `Choose a seat to swap with ${source.name}.` : ''}</p>
            <p>
              Packs pass to the next seat in boosters 1 and 3, and to the previous seat in booster
              2.
            </p>
          </div>
          <div className={styles.setup}>
            {isHost && (
              <BoosterLineup
                canStart={canStart}
                busy={busy}
                downloadWaiting={downloadWaiting}
                start={start}
              />
            )}
            <p role="status" hidden={busy}>
              {!connected
                ? 'Reconnecting to the draft pod…'
                : people.length < 2
                  ? 'Waiting for another player to join.'
                  : away
                    ? `Waiting for ${away.name} to reconnect.`
                    : isHost
                      ? 'Everyone is online.'
                      : `Waiting for ${hostName} to start the draft.`}
            </p>
            <HostingNote draft hostName={isHost ? undefined : hostName} />
          </div>
        </div>
      )}
    </section>
  )
}
