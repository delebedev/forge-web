import { reportNearby } from '@engine/runtime/nearby-health'
import { useId, useRef, useState, type FormEvent } from 'react'
import { Modal } from '@shared/ui/Modal'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import styles from './OpenTableInvite.module.css'
import { InviteCamera } from './InviteCamera'
import { pastedTableInvite } from './paste-invite'

export function OpenTableInvite({ onJoin }: { onJoin: (path: string) => void }) {
  const [input, setInput] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [camera, setCamera] = useState<'idle' | 'scanning' | 'unavailable'>('idle')
  const started = useRef<number | undefined>(undefined)
  function finish(result: 'read' | 'camera' | 'cancelled') {
    if (started.current !== undefined) {
      reportNearby({ event: 'nearby.scan', result }, started.current)
      started.current = undefined
    }
    setCamera(result === 'camera' ? 'unavailable' : 'idle')
  }
  const problem = useId()
  const canScan = !!navigator.mediaDevices?.getUserMedia && !input.trim()

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!input.trim()) {
      return
    }
    const target = pastedTableInvite(input, location.origin)
    if (target) {
      onJoin(target)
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
            setCamera('idle')
            setInput(event.currentTarget.value)
            setInvalid(false)
          }}
        />
      </label>
      {canScan ? (
        <Button
          variant="secondary"
          aria-haspopup="dialog"
          onClick={() => {
            started.current = Date.now()
            setCamera('scanning')
          }}
        >
          Scan QR
        </Button>
      ) : (
        <Button type="submit" variant="secondary" disabled={!input.trim()}>
          Join table
        </Button>
      )}
      {camera === 'scanning' && (
        <Modal open title="Scan invite" onClose={() => finish('cancelled')} maxWidth="420px">
          <InviteCamera
            onJoin={(target) => {
              finish('read')
              onJoin(target)
            }}
            onClose={() => finish('cancelled')}
            onFailure={() => finish('camera')}
          />
        </Modal>
      )}
      {camera === 'unavailable' && (
        <p className={styles.error} role="alert">
          Camera unavailable. Paste the invite link instead.
        </p>
      )}
      {invalid && (
        <p className={styles.error} id={problem} role="alert">
          Paste a Forge invite link from this site.
        </p>
      )}
    </form>
  )
}
