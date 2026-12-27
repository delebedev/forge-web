import { useEffect, useState, type FormEvent } from 'react'
import type { FriendDraftRoom } from '@contract/friend-draft-wire'
import type { DraftCard, SealedSet } from '@shared/api/contracts'
import { loadCardIndex } from '@shared/cards/card-index'
import { webDraftCards } from '@shared/cards/catalog'
import { reactNavigate, useRouter } from '@shared/router'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { DraftWorkspace } from './draft/DraftWorkspace'
import { SetPicker } from './SetPicker'
import { LimitedDeckBuilder } from './LimitedDeckBuilder'
import { createFriendDraft, useFriendDraftRoom } from './friend-draft-room'
import styles from './FriendDraftRoute.module.css'

const HOME = '/play/limited?mode=draft'
const INVITE = HOME + '&friends=1'

function useSets() {
  const [sets, setSets] = useState<SealedSet[]>()
  useEffect(() => {
    let active = true
    void loadCardIndex()
      .then(({ sets }) => {
        if (active) {
          setSets(sets)
        }
      })
      .catch(() => {
        if (active) {
          setSets([])
        }
      })
    return () => {
      active = false
    }
  }, [])
  return sets
}

export function FriendDraftRoute({ code }: { code?: string }) {
  return code ? <JoinedDraft key={code} code={code} /> : <OpenDraft />
}

function OpenDraft() {
  const router = useRouter()
  const sets = useSets()
  const [name, setName] = useState('')
  const [seats, setSeats] = useState(8)
  const [packSets, setPackSets] = useState<FriendDraftRoom['packSets']>(['FDN', 'FDN', 'FDN'])
  const [packSlot, setPackSlot] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  async function create(event: FormEvent) {
    event.preventDefault()
    if (pending || !name.trim()) {
      return
    }
    setPending(true)
    setError(undefined)
    try {
      const room = await createFriendDraft(name, seats, packSets)
      router.navigate(INVITE + '&table=' + room.code)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open the draft.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className={styles.page}>
      <h1>Draft with friends</h1>
      <a href={HOME}>Back to Booster Draft</a>
      <form onSubmit={(event) => void create(event)}>
        <div className={styles.fields}>
          <label>
            Your name
            <TextField
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={24}
              required
            />
          </label>
          <label>
            Seat limit
            <select value={seats} onChange={(event) => setSeats(Number(event.target.value))}>
              {[2, 3, 4, 5, 6, 7, 8].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className={styles.fields} role="group" aria-label="Draft packs">
          {packSets.map((code, slot) => (
            <Button
              key={slot}
              variant="secondary"
              aria-pressed={slot === packSlot}
              onClick={() => setPackSlot(slot)}
            >
              Pack {'ABC'[slot]} · {sets?.find((set) => set.code === code)?.name ?? code}
            </Button>
          ))}
        </div>
        <SetPicker
          sets={sets ?? []}
          loading={sets === undefined}
          selectedCode={packSets[packSlot] ?? packSets[0]}
          onSelect={(set) => {
            setPackSets((previous) => {
              const next: FriendDraftRoom['packSets'] = [...previous]
              next[packSlot] = set
              return next
            })
          }}
        >
          <Button type="submit" disabled={!name.trim() || pending || !sets?.length}>
            {pending ? 'Opening draft…' : 'Open draft lobby'}
          </Button>
        </SetPicker>
      </form>
      {sets?.length === 0 && <p role="alert">Could not load the set catalog.</p>}
      {error && <p role="alert">{error}</p>}
    </main>
  )
}

function JoinedDraft({ code }: { code: string }) {
  const { room, error, gone, pending, mutate, leave } = useFriendDraftRoom(code)
  const sets = useSets()
  const [name, setName] = useState('')
  const [fillWithBots, setFillWithBots] = useState(true)
  const router = useRouter()

  async function exit() {
    if (await leave()) {
      router.navigate(HOME)
    }
  }

  if (room?.draft && !gone) {
    return (
      <SharedDraftBoard
        room={room}
        sets={sets ?? []}
        error={error}
        pending={pending}
        mutate={mutate}
      />
    )
  }

  return (
    <main className={styles.page}>
      <h1>Draft with friends</h1>
      {room && !gone && (
        <>
          <p>
            {room.packSets
              .map((code) => sets?.find((set) => set.code === code)?.name ?? code)
              .join(' → ')}
          </p>
          <p role="status">
            {room.people.length} of {room.limit} seats filled
          </p>
          <ol aria-label="Players">
            {room.people.map((person, index) => (
              <li key={person}>
                {person}
                {index === 0 && ' (host)'}
              </li>
            ))}
          </ol>
          {room.seat === null ? (
            room.started ? (
              <p>This draft has already started.</p>
            ) : (
              <form
                className={styles.fields}
                onSubmit={(event) => {
                  event.preventDefault()
                  void mutate('join', { name })
                }}
              >
                <label>
                  Your name
                  <TextField
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={24}
                    required
                  />
                </label>
                <Button
                  type="submit"
                  disabled={!name.trim() || pending || room.people.length >= room.limit}
                >
                  Join draft
                </Button>
              </form>
            )
          ) : (
            <>
              <label className={styles.invite}>
                Invite link
                <input
                  readOnly
                  value={window.location.href}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </label>
              {room.host ? (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={fillWithBots}
                      onChange={(e) => setFillWithBots(e.target.checked)}
                    />{' '}
                    Fill empty seats with bots
                  </label>
                  <p>
                    {room.people.length} players,{' '}
                    {fillWithBots ? room.limit - room.people.length : 0} bots
                  </p>
                  <Button
                    onClick={() => void mutate('start', { fillWithBots })}
                    disabled={pending || (!fillWithBots && room.people.length < 2)}
                  >
                    Start draft
                  </Button>
                </>
              ) : (
                <p>Waiting for the host to start.</p>
              )}
              <Button variant="secondary" onClick={() => void exit()} disabled={pending}>
                {room.host ? 'Close lobby' : 'Leave lobby'}
              </Button>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {(!room || gone || room.seat === null) && <a href={HOME}>Back to Booster Draft</a>}
    </main>
  )
}

function SharedDraftBoard({
  room,
  sets,
  error,
  pending,
  mutate,
}: {
  room: FriendDraftRoom
  sets: SealedSet[]
  error: string | null
  pending: boolean
  mutate: (action: string, body: object) => Promise<void>
}) {
  const draft = room.draft!
  const [cards, setCards] = useState<{ key: string; pack: DraftCard[]; pool: DraftCard[] }>()
  const [sideboard, setSideboard] = useState(false)
  const key = JSON.stringify([draft.pack, draft.pool])
  useEffect(() => {
    let active = true
    const [pack, pool] = JSON.parse(key) as [string[], string[]]
    void Promise.all([webDraftCards(pack), webDraftCards(pool)]).then(([pack, pool]) => {
      if (active) {
        setCards({ key, pack, pool })
      }
    })
    return () => {
      active = false
    }
  }, [key])

  if (draft.finished && cards?.key === key) {
    return (
      <main className={styles.page}>
        <h1>Build your draft deck</h1>
        <a href={HOME}>Back to Booster Draft</a>
        <LimitedDeckBuilder
          pool={cards.pool}
          initialSide="mainboard"
          sidePicks={draft.sidePicks}
          error={error}
          exportList
          actions={
            <Button variant="secondary" onClick={() => reactNavigate(INVITE)}>
              New Draft with Friends
            </Button>
          }
          onBack={() => reactNavigate(HOME)}
        />
      </main>
    )
  }
  return (
    <div className={styles.board}>
      <div className={styles.boardStatus}>
        <span>
          Seat {room.seat} · {room.people.length} players · {room.bots} bots
        </span>
        {draft.waiting && <span role="status">Waiting for the other players.</span>}
        <a href={HOME}>Back to Booster Draft</a>
      </div>
      <DraftWorkspace
        set={sets.find((set) => set.code === room.packSets[draft.round])}
        pack={cards?.key === key ? cards.pack : []}
        pool={cards?.pool ?? []}
        round={draft.round}
        pick={draft.pick}
        picking={pending}
        error={error}
        sidePicks={draft.sidePicks}
        sideboard={sideboard}
        onToggleSideboard={() => setSideboard(!sideboard)}
        onPick={(card) => {
          if (draft.packId !== null) {
            void mutate('pick', {
              turn: draft.turn,
              packId: draft.packId,
              card: card.name,
              sideboard,
            })
          }
        }}
      />
    </div>
  )
}
