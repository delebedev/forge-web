import { HostingNote } from '@shared/ui/HostingNote'
import { useState, type FormEvent } from 'react'
import { browserHint } from '@engine/worker/browser-support'
import { TableNameSchema, teamTable, type TableFormat } from '@contract/table-wire'
import { Button } from '@shared/ui/Button'
import { ConfirmDialog } from '@shared/ui/ConfirmDialog'
import { PreviewLabel } from '@shared/ui/PreviewLabel'
import { TextField } from '@shared/ui/Field'
import type { CreateProblem, CreateTableFn, CreateTableResult } from './session'
import styles from './Table.module.css'
import type { GuestReturn } from './owned-save'
import { FORMAT_NAMES } from './TableFrame'
import { PrepareNearby } from './PrepareNearby'
import { OpenTableInvite } from './OpenTableInvite'

const FORMATS: { value: TableFormat; name: string; people: string }[] = [
  { value: 'commander', name: 'Commander', people: 'Two to four players' },
  { value: 'commander-2hg', name: 'Two-Headed Giant', people: 'Commander · 2 vs 2' },
  { value: 'commander-archenemy', name: 'Archenemy', people: 'Commander · 3 vs 1' },
  { value: 'constructed', name: 'Constructed', people: 'Two players' },
  { value: 'draft', name: 'Limited', people: 'Two to eight players' },
]

export const CREATE_PROBLEMS: Record<CreateProblem, string> = {
  busy: 'You already have a table open. Go back to it, or close it before you open another.',
  'slow-down': 'You opened several tables in a short time. Wait a few minutes, then try again.',
  cookies:
    'Your browser blocks cookies for this site. A cookie holds your seat, so allow them and try again.',
  capacity: 'Too many tables are open right now. Try again in a few minutes.',
  unavailable: 'The table could not open. Check your connection, then try again.',
}

/** The host's first form. */
export function OpenTable({
  create,
  onCreated,
  canUseSavedDecks,
  savedSeat,
  returnOnly,
  nearby,
  offline,
  savedHostCode,
  discard,
  pod,
}: {
  create: CreateTableFn
  onCreated: (code: string) => void
  canUseSavedDecks: boolean
  savedSeat?: GuestReturn
  returnOnly?: boolean
  nearby?: boolean
  offline?: boolean
  savedHostCode?: string
  discard?: (code: string) => Promise<boolean>
  pod?: { create: (name: string) => Promise<CreateTableResult>; onCreated: (code: string) => void }
}) {
  const [format, setFormat] = useState<TableFormat>(() => {
    const requested = new URLSearchParams(window.location.search).get('format')
    return requested === 'constructed' ||
      requested === 'commander-2hg' ||
      requested === 'commander-archenemy'
      ? requested
      : 'commander'
  })
  const [together, setTogether] = useState(true)
  const shared = format === 'draft' && together && pod
  const opened = shared ? shared.onCreated : onCreated
  const hint = browserHint(format.startsWith('commander') ? 'four-player-table' : 'table')
  const [name, setName] = useState('')
  const [opening, setOpening] = useState(false)
  const [failure, setFailure] = useState<Extract<CreateTableResult, { problem: unknown }>>()
  const parsedName = TableNameSchema.safeParse(name)

  async function open(event: FormEvent) {
    event.preventDefault()
    if (opening || !parsedName.success) {
      return
    }
    setOpening(true)
    setFailure(undefined)
    const result = await (
      shared ? shared.create(parsedName.data) : create(format, parsedName.data)
    ).catch(() => ({ problem: 'unavailable' }) as const)
    setOpening(false)
    if ('problem' in result) {
      setFailure(result)
    } else {
      opened(result.code)
    }
  }

  const running = failure?.problem === 'busy' ? failure.code : undefined
  const saved = (
    <>
      {savedHostCode && discard && (
        <SavedTable code={savedHostCode} resume={onCreated} discard={discard} />
      )}
      {savedSeat && (
        <section className={styles.saved} aria-label="Your saved seat">
          <h2>{savedSeat.host}’s table</h2>
          <p>
            {FORMAT_NAMES[savedSeat.format]} · Game {savedSeat.game}
          </p>
          <div className={styles.actions}>
            <Button
              onClick={() =>
                location.assign(
                  `/play/table${savedSeat.as === 1 ? '' : '?as=' + savedSeat.as}#${savedSeat.code}`,
                )
              }
            >
              Return to seat {savedSeat.seat}
            </Button>
          </div>
        </section>
      )}
    </>
  )
  if (returnOnly) {
    return (
      <div className={styles.panel}>
        {saved}
        <p>
          The server is unavailable. Reopen your game and use Forge Nearby to reconnect on the same
          Wi-Fi.
        </p>
      </div>
    )
  }
  return (
    <div className={styles.panel}>
      {saved}
      {nearby && (
        <section className={styles.saved} aria-label="Join nearby">
          <div className={styles.actions}>
            <Button variant="secondary" onClick={() => location.assign('/play/table#nearby')}>
              Join nearby
            </Button>
            <p>
              Scan a player’s <strong>Invite nearby</strong> code on the same Wi-Fi.
            </p>
          </div>
        </section>
      )}
      {!offline && <OpenTableInvite onJoin={(target) => location.assign(target)} />}
      <form className={styles.open} onSubmit={(event) => void open(event)}>
        <h1>Open a private table</h1>
        {hint && <p>{hint}</p>}
        <fieldset className={styles.formats} disabled={opening}>
          <legend>Format</legend>
          {FORMATS.map(({ value, name, people }) => (
            <label key={value}>
              <input
                type="radio"
                name="format"
                value={value}
                checked={value === format}
                onChange={() => {
                  setFailure(undefined)
                  setFormat(value)
                }}
              />
              <span>
                <strong>{teamTable(value) ? <PreviewLabel>{name}</PreviewLabel> : name}</strong>
                <small>{people}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {pod && format === 'draft' && (
          <fieldset className={styles.formats} disabled={opening}>
            <legend>Limited</legend>
            {[true, false].map((sharedPacks) => (
              <label key={String(sharedPacks)}>
                <input
                  type="radio"
                  name="limited"
                  checked={together === sharedPacks}
                  onChange={() => {
                    setFailure(undefined)
                    setTogether(sharedPacks)
                  }}
                />
                <span>
                  <strong>{sharedPacks ? 'Draft together' : 'Bring separate decks'}</strong>
                  <small>
                    {sharedPacks
                      ? 'Pass packs with friends. Bots fill empty seats.'
                      : 'Two players. Draft separately, play Sealed or bring a list.'}
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <label className={styles.field}>
          Your name
          <TextField
            value={name}
            maxLength={TableNameSchema.maxLength ?? undefined}
            required
            autoComplete="nickname"
            disabled={opening}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </label>
        <HostingNote draft={!!shared} />
        {!offline && !shared && !canUseSavedDecks && (
          <p>
            For decks saved in your account, <a href="/login">sign in</a> before you open the table.
          </p>
        )}
        {failure && (
          <div className={styles.problem} role="alert">
            <p>{CREATE_PROBLEMS[failure.problem]}</p>
            {running && (
              <Button variant="secondary" size="compact" onClick={() => opened(running)}>
                Go to your table
              </Button>
            )}
          </div>
        )}
        <Button type="submit" disabled={opening || !parsedName.success}>
          {opening ? 'Opening…' : shared ? 'Open draft pod' : 'Open table'}
        </Button>
      </form>
      {!offline && <PrepareNearby />}
    </div>
  )
}

function SavedTable({
  code,
  resume,
  discard,
}: {
  code: string
  resume: (code: string) => void
  discard: (code: string) => Promise<boolean>
}) {
  const [state, setState] = useState<'idle' | 'confirm' | 'closing' | 'locked' | 'closed'>('idle')
  async function close() {
    if (state !== 'confirm') {
      return
    }
    setState('closing')
    const closed = await discard(code).catch(() => false)
    setState(closed ? 'closed' : 'locked')
  }
  if (state === 'closed') {
    return null
  }
  return (
    <section className={styles.saved} aria-label="Your private table">
      <h2>Your private table</h2>
      <p>Return to the table you host in this browser. Your friends can use the same invite.</p>
      <div className={styles.actions}>
        <Button onClick={() => resume(code)}>Resume table</Button>
        <Button variant="secondary" onClick={() => setState('confirm')}>
          Close table
        </Button>
      </div>
      {state === 'locked' && (
        <p role="alert">Couldn’t close this table. If it’s open in another tab, close it there.</p>
      )}
      {(state === 'confirm' || state === 'closing') && (
        <ConfirmDialog
          title="Close your saved table?"
          text="Everyone loses their seat. Any game in progress ends and its save is deleted."
          cancel="Keep table"
          confirm="Close table"
          disabled={state === 'closing'}
          onClose={() => setState('idle')}
          onConfirm={() => void close()}
        />
      )}
    </section>
  )
}
