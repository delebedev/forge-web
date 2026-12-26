import { useState, type FormEvent } from 'react'
import { Button } from './Button'
import { TextField } from './Field'
import styles from './RenameForm.module.css'

/** Changes a name in its place. Escape and Cancel keep the old one. */
export function RenameForm({
  name,
  label,
  where = '',
  maxLength,
  valid,
  onSave,
  onClose,
}: {
  name: string
  label: string
  /** Tells one form from another on the same page, such as "in seat 2". */
  where?: string
  maxLength?: number
  /** The name to save, or null when this one will not do. */
  valid: (draft: string) => string | null
  onSave: (name: string) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(name)
  const checked = valid(draft)
  function save(event: FormEvent) {
    event.preventDefault()
    if (checked !== null) {
      onSave(checked)
      onClose()
    }
  }
  return (
    <form
      className={styles.rename}
      onSubmit={save}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
    >
      <TextField
        autoFocus
        aria-label={`${label} ${where}`.trim()}
        value={draft}
        maxLength={maxLength}
        onChange={(event) => setDraft(event.currentTarget.value)}
      />
      <Button
        type="submit"
        size="compact"
        disabled={checked === null}
        aria-label={`Save name ${where}`.trim()}
      >
        Save
      </Button>
      <Button
        variant="secondary"
        size="compact"
        aria-label={`Cancel name change ${where}`.trim()}
        onClick={onClose}
      >
        Cancel
      </Button>
    </form>
  )
}
