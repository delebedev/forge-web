import { useEffect, useEffectEvent, useState } from 'react'
import { desktopModeIpad, deviceClass } from '@engine/worker/browser-runtime'
import { loadingMessages } from '@shared/loading-messages'
import { track } from '@shared/observability/analytics'
import { browserEnvironment } from '@shared/observability/browser-environment'
import { installed } from '@shared/pwa/install'
import styles from './LoadingNote.module.css'

type Context = { when: 'start' | 'resume' | 'friends'; format?: string | undefined }

const REVEAL_MS = 800
const HIDE_MS = 8000
const FADE_MS = 420
const IMPRESSION_MS = 2000

function choose({ when, format }: Context) {
  const env = browserEnvironment()
  return loadingMessages.choose({
    when,
    ...(format ? { format } : {}),
    device: deviceClass(),
    os: desktopModeIpad(navigator) ? 'ios' : env.os_family.toLowerCase(),
    browser: env.browser_family.toLowerCase(),
    mode: installed() ? 'pwa' : 'browser',
  })
}

export function LoadingNote({ when, format, suppressed }: Context & { suppressed: boolean }) {
  const [note, setNote] = useState<
    (NonNullable<ReturnType<typeof choose>> & { context: Context['when'] }) | null
  >(null)
  const reveal = useEffectEvent(() => {
    if (suppressed || document.hidden) {
      return
    }
    const selected = choose({ when, format })
    if (selected) {
      setNote({ ...selected, context: when })
    }
  })
  useEffect(() => {
    const show = window.setTimeout(() => reveal(), REVEAL_MS)
    const hide = window.setTimeout(() => setNote(null), HIDE_MS)
    return () => {
      clearTimeout(show)
      clearTimeout(hide)
    }
  }, [])
  useEffect(() => {
    if (!note) {
      return
    }
    if (suppressed) {
      setNote(null)
      return
    }
    const fade = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : FADE_MS
    const ready = performance.now() + fade
    let timer: number
    const visible = () => {
      clearTimeout(timer)
      if (document.visibilityState === 'visible') {
        timer = window.setTimeout(
          () => {
            if (document.hidden) {
              return
            }
            document.removeEventListener('visibilitychange', visible)
            track('loading-message-shown', {
              message_id: note.id,
              context: note.context,
              priority: note.priority,
              device_class: deviceClass(),
            })
          },
          IMPRESSION_MS + Math.max(0, ready - performance.now()),
        )
      }
    }
    visible()
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [note, suppressed])
  return note && !suppressed ? <div className={styles.note}>{note.text}</div> : null
}
