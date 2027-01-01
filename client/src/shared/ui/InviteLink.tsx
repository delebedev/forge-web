import { useRef, useState } from 'react'
import { trackInviteAction, type InviteKind } from '@shared/observability/invite-analytics'
import { Button } from './Button'
import { TextField } from './Field'
import { Modal } from './Modal'
import styles from './InviteLink.module.css'

type Code =
  { link: string; status: 'loading' | 'failed' } | { link: string; status: 'ready'; image: string }

export function InviteLink({ link, kind }: { link: string; kind: InviteKind }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'manual'>('ready')
  const [code, setCode] = useState<Code>()
  const [shareFailed, setShareFailed] = useState(false)
  const sharing = useRef(false)
  const shown = useRef<Code>(undefined)
  const open = code?.link === link
  const canShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    (typeof navigator.canShare !== 'function' || navigator.canShare({ url: link }))

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setStatus('copied')
      trackInviteAction(kind, 'copy')
    } catch {
      setStatus('manual')
    }
  }

  function showCode() {
    const request: Code = { link, status: 'loading' }
    setCode(request)
    setShareFailed(false)
    void import('./invite-qr')
      .then(({ inviteQr }) => inviteQr(link))
      .then(
        (image) =>
          setCode((current) => (current === request ? { link, status: 'ready', image } : current)),
        () => setCode((current) => (current === request ? { link, status: 'failed' } : current)),
      )
  }

  async function share() {
    if (sharing.current) {
      return
    }
    sharing.current = true
    try {
      setShareFailed(false)
      await navigator.share({ title: 'Forge invite', url: link })
      trackInviteAction(kind, 'share')
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setShareFailed(true)
      }
    } finally {
      sharing.current = false
    }
  }

  const manual = status === 'manual' && (
    <TextField
      aria-label="Invite link"
      readOnly
      autoFocus
      value={link}
      onFocus={(event) => event.currentTarget.select()}
    />
  )
  const copyButton = (
    <Button variant="secondary" onClick={() => void copy()}>
      {status === 'copied' ? 'Link copied' : 'Copy invite link'}
    </Button>
  )

  return (
    <div className={styles.invite}>
      {!open && manual}
      <div className={styles.actions}>
        {canShare && !shareFailed ? (
          <Button variant="secondary" onClick={() => void share()}>
            Share invite
          </Button>
        ) : (
          copyButton
        )}
        <Button variant="secondary" aria-haspopup="dialog" onClick={showCode}>
          Show QR
        </Button>
      </div>
      {!open && shareFailed && (
        <p role="status">Couldn’t open the share menu. Copy the link instead.</p>
      )}
      {open && (
        <Modal open title="Invite friends" onClose={() => setCode(undefined)} maxWidth="400px">
          <div className={styles.dialog}>
            <div className={styles.code}>
              {code.status === 'ready' ? (
                <img
                  width="240"
                  height="240"
                  src={code.image}
                  alt="QR code for the invite"
                  onLoad={() => {
                    if (shown.current !== code) {
                      shown.current = code
                      trackInviteAction(kind, 'qr')
                    }
                  }}
                />
              ) : (
                <p role="status">
                  {code.status === 'loading'
                    ? 'Preparing QR code…'
                    : 'The QR code could not load. Copy the link below.'}
                </p>
              )}
            </div>
            {code.status === 'ready' && <p>Scan with your phone’s camera to join.</p>}
            {manual}
            <div className={styles.actions}>{copyButton}</div>
          </div>
        </Modal>
      )}
    </div>
  )
}
