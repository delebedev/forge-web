import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { useState } from 'react'
import { POD_SIZE } from '@contract/pod-wire'
import { TableNameSchema } from '@contract/table-wire'
import { useCardIndex } from '@features/decks/use-card-index'
import { SetPicker } from '@features/limited/SetPicker'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { RenameForm } from '@shared/ui/RenameForm'
import type { PodLobbyProps } from './pod-screen'
import styles from './PodLobby.module.css'

const SEATS = Array.from({ length: POD_SIZE }, (_, index) => index)

function Invite({ link }: { link: string }) {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      setManual(true)
    }
  }

  return (
    <>
      {manual && (
        <TextField
          aria-label="Invite link"
          autoFocus
          readOnly
          value={link}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      <Button variant="secondary" onClick={() => void copy()}>
        {copied ? 'Link copied' : 'Copy invite link'}
      </Button>
    </>
  )
}

function BoosterLineup({
  canStart,
  busy,
  start,
}: Pick<PodLobbyProps, 'busy' | 'start'> & { canStart: boolean }) {
  const { index, failed, retry } = useCardIndex()
  const [choice, setChoice] = useState<[string, string?, string?]>()
  const sets = index?.sets ?? []
  const defaultCode = sets.find(({ code }) => code === 'FDN')?.code ?? sets[0]?.code ?? ''
  const [a = defaultCode, b = a, c = a] = choice ?? []

  function chooseSet(code: string, slot?: number) {
    if (slot === undefined) {
      setChoice([code])
      return
    }
    setChoice((previous) => {
      const next: [string, string?, string?] = [...(previous ?? [a])]
      next[slot] = code
      return next
    })
  }

  if (busy) {
    return <LoadingStatus title="Opening boosters" />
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
          selectedCode={a}
          loading={!index}
          draftPacks={[a, b, c]}
          onSelect={chooseSet}
        >
          <Button disabled={!canStart || !a} onClick={() => start([a, b, c])}>
            Start draft
          </Button>
        </SetPicker>
      )}
    </section>
  )
}

export function PodLobby({ state, send, invite, connected, busy, start, onLeave }: PodLobbyProps) {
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
          {invite && <Invite key={invite} link={invite} />}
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
            {isHost && <BoosterLineup canStart={canStart} busy={busy} start={start} />}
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
            <p>
              {isHost
                ? 'Your browser runs the draft and can see every pack and pool.'
                : `The draft runs in ${hostName}’s browser, which can see every pack and pool.`}
            </p>
          </div>
        </div>
      )}
    </section>
  )
}
