import { useEffect, useState } from 'react'
import { markInstallSeen, suggestInstall } from './install'
import { Button } from '@shared/ui/Button'
import { InstallGuide, openInstallGuide } from './InstallGuide'
import styles from '@shared/ui/BottomNotice.module.css'

export function InstallSuggestion({ route }: { route: string }) {
  const [visible, setVisible] = useState(() => suggestInstall(route))
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (visible) {
      markInstallSeen()
    }
  }, [visible])

  function dismiss() {
    // Both actions remove their button. Give the guide a live return target before it opens.
    document.querySelector('main')?.focus({ preventScroll: true })
    setVisible(false)
  }

  if (open) {
    return <InstallGuide onClose={() => setOpen(false)} />
  }
  if (!visible) {
    return null
  }
  return (
    <section className={styles.notice} aria-label="Install Forge">
      <img className={styles.portrait} src="/icon-512.png?v=clay" width="52" height="52" alt="" />
      <div className={styles.summary}>
        <span>Forge</span>
        <strong>Play from your Home Screen</strong>
      </div>
      <Button
        size="compact"
        aria-haspopup="dialog"
        onClick={() => {
          openInstallGuide('after-game')
          dismiss()
          setOpen(true)
        }}
      >
        Show me how
      </Button>
      <Button size="compact" variant="secondary" onClick={dismiss}>
        Not now
      </Button>
    </section>
  )
}
