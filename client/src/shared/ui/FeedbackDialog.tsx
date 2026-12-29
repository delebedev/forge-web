import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { feedbackForm, feedbackFrameUrl, type BugReport } from '@shared/feedback'
import { cx } from '@shared/react/cx'
import { Button } from './Button'
import modal from './Modal.module.css'
import styles from './FeedbackDialog.module.css'

const FORM_ORIGIN = 'https://tally.so'
const SLOW_FORM_MS = 8_000

/** True while the player writes feedback: whatever would open over the form waits. */
export function useFeedbackOpen(): boolean {
  return useSyncExternalStore(
    feedbackForm.subscribe,
    () => feedbackForm.snapshot() !== null,
    () => false,
  )
}

/** The feedback form over the current page. Mounted once, beside the app. */
export function FeedbackDialog() {
  const report = useSyncExternalStore(
    feedbackForm.subscribe,
    feedbackForm.snapshot,
    feedbackForm.snapshot,
  )
  return report && <FeedbackForm key={report.reportId} report={report} />
}

function formEvent(data: unknown): unknown {
  try {
    return (typeof data === 'string' ? JSON.parse(data) : data)?.event
  } catch {
    return undefined
  }
}

function FeedbackForm({ report }: { report: BugReport }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  // The form is on another origin: having had focus is all that shows it may hold text.
  const touched = useRef(false)
  const [loading, setLoading] = useState<'loading' | 'slow' | 'loaded'>('loading')
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState(false)
  const frameUrl = feedbackFrameUrl(report)

  // Native and modal: over the board's own dialogs, with everything behind it inert.
  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    dialog.showModal()
    // Not the Close button, which a stray Space or Enter would press.
    dialog.focus()
    return () => dialog.close()
  }, [])

  useEffect(() => {
    const slow = setTimeout(
      () => setLoading((now) => (now === 'loading' ? 'slow' : now)),
      SLOW_FORM_MS,
    )
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== FORM_ORIGIN || event.source !== frameRef.current?.contentWindow) {
        return
      }
      const name = formEvent(event.data)
      if (name === 'Tally.FormLoaded') {
        setLoading('loaded')
      } else if (name === 'Tally.FormSubmitted') {
        touched.current = false
        setAsking(false)
        setSent(true)
      }
    }
    // Browsers differ on whether the frame is already the active element during the blur.
    let settled: ReturnType<typeof setTimeout> | undefined
    const onBlur = () => {
      clearTimeout(settled)
      settled = setTimeout(() => {
        if (frameRef.current && document.activeElement === frameRef.current) {
          touched.current = true
        }
      })
    }
    window.addEventListener('message', onMessage)
    window.addEventListener('blur', onBlur)
    return () => {
      clearTimeout(slow)
      clearTimeout(settled)
      window.removeEventListener('message', onMessage)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  useEffect(() => {
    if (asking) {
      keepRef.current?.focus()
    }
  }, [asking])
  useEffect(() => {
    if (sent) {
      closeRef.current?.focus()
    }
  }, [sent])

  const requestClose = () => {
    if (touched.current) {
      setAsking(true)
    } else {
      feedbackForm.close()
    }
  }
  const keepWriting = () => {
    setAsking(false)
    frameRef.current?.focus()
  }

  return (
    <dialog
      ref={dialogRef}
      // The form's address names the game, so visit recordings (rrweb) leave the dialog out.
      className={cx('public-theme', modal.modalPanel, styles.dialog, 'rr-block')}
      aria-labelledby="feedback-title"
      tabIndex={-1}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          requestClose()
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          if (asking) {
            keepWriting()
          } else {
            requestClose()
          }
        }
      }}
      onCancel={(event) => {
        event.preventDefault()
        requestClose()
      }}
      onClose={() => {
        // A browser may close it without asking, as Android does on a second Back.
        if (touched.current) {
          dialogRef.current?.showModal()
        }
        requestClose()
      }}
    >
      <div className={styles.panel}>
        <div className={modal.modalHeader}>
          <h2 id="feedback-title">{sent ? 'Thank you' : 'Feedback'}</h2>
          <button
            type="button"
            className={modal.modalClose}
            aria-label="Close"
            onClick={requestClose}
          >
            &times;
          </button>
        </div>
        {sent ? (
          <div className={styles.message} role="status">
            <p>Your feedback was sent.</p>
            <Button ref={closeRef} onClick={feedbackForm.close}>
              Close
            </Button>
          </div>
        ) : frameUrl ? (
          <>
            {asking && (
              <div className={styles.ask} role="alert">
                <p>Close without sending? What you wrote will be lost.</p>
                <Button ref={keepRef} size="compact" onClick={keepWriting}>
                  Keep writing
                </Button>
                <Button size="compact" variant="secondary" onClick={feedbackForm.close}>
                  Discard
                </Button>
              </div>
            )}
            {loading === 'slow' && (
              <p className={styles.slow} role="status">
                Form not showing?{' '}
                <a href={report.url} target="_blank" rel="noopener noreferrer">
                  Open it in a new tab
                </a>
              </p>
            )}
            <iframe
              ref={frameRef}
              className={styles.frame}
              title="Feedback form"
              src={frameUrl}
              data-loading={loading === 'loading' || undefined}
            />
          </>
        ) : (
          <div className={styles.message}>
            <p>
              This copy does not send reports to Forge Web. Report local issues to the person
              running it. For the maintained project, use{' '}
              <a href="https://forgeweb.app/about" target="_blank" rel="noopener noreferrer">
                Forge Web’s contact page
              </a>
              .
            </p>
          </div>
        )}
      </div>
    </dialog>
  )
}
