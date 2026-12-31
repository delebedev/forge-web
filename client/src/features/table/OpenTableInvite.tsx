import { useId, useState, type FormEvent } from 'react'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import styles from './OpenTableInvite.module.css'
import { pastedTableInvite } from './paste-invite'

export function OpenTableInvite() {
  const [input, setInput] = useState('')
  const [invalid, setInvalid] = useState(false)
  const problem = useId()

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const target = pastedTableInvite(input, location.origin)
    if (target) {
      location.assign(target)
    } else {
      setInvalid(true)
    }
  }

  return (
    <form className={styles.form} onSubmit={join}>
      <label className={styles.field}>
        Join with an invite link
        <TextField
          placeholder="Paste invite link"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          value={input}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? problem : undefined}
          onChange={(event) => {
            setInput(event.currentTarget.value)
            setInvalid(false)
          }}
        />
      </label>
      <Button type="submit" variant="secondary" disabled={!input.trim()}>
        Join table
      </Button>
      {invalid && (
        <p className={styles.error} id={problem} role="alert">
          Paste a Forge invite link from this site.
        </p>
      )}
    </form>
  )
}
