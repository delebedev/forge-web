import { useState, type FormEvent } from 'react'
import { browserHint } from '@engine/worker/browser-support'
import { TableNameSchema, type TableFormat } from '@contract/table-wire'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import type { CreateProblem, CreateTableFn, CreateTableResult } from './session'
import styles from './Table.module.css'
import { OpenTableInvite } from './OpenTableInvite'

const FORMATS: { value: TableFormat; name: string; people: string }[] = [
  { value: 'commander', name: 'Commander', people: 'Two to four players' },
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
  pod,
}: {
  create: CreateTableFn
  onCreated: (code: string) => void
  canUseSavedDecks: boolean
  pod?: { create: (name: string) => Promise<CreateTableResult>; onCreated: (code: string) => void }
}) {
  const [format, setFormat] = useState<TableFormat>(() =>
    new URLSearchParams(window.location.search).get('format') === 'constructed'
      ? 'constructed'
      : 'commander',
  )
  const [together, setTogether] = useState(true)
  const shared = format === 'draft' && together && pod
  const opened = shared ? shared.onCreated : onCreated
  const hint = browserHint(format === 'commander' ? 'four-player-table' : 'table')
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
  return (
    <div className={styles.panel}>
      <OpenTableInvite />
      <form className={styles.open} onSubmit={(event) => void open(event)}>
        <h1>Open a private table</h1>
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
                <strong>{name}</strong>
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
        {shared ? (
          <p>
            Your browser runs the draft and can see all packs and picks. Keep this tab open for your
            friends.
          </p>
        ) : (
          <p>
            <strong>The game runs in your browser. Closing this tab ends the table.</strong> Your
            browser can see every hand and deck.
          </p>
        )}
        {hint && <p>{hint}</p>}
        {!shared && !canUseSavedDecks && (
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
    </div>
  )
}
