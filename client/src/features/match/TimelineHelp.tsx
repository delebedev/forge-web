import { useId } from 'react'
import styles from './TimelineHelp.module.css'

export function TimelineHelp({ onHelp }: { onHelp?: () => void }) {
  const id = useId()
  return (
    <>
      <button
        type="button"
        className={styles.help}
        aria-label="How does the timeline work?"
        popoverTarget={id}
      >
        ?
      </button>
      <div
        id={id}
        popover="auto"
        onToggle={(event) => {
          if (event.newState === 'open') {
            onHelp?.()
          }
        }}
        className={styles.hint}
      >
        <strong>Game timeline</strong>
        <br />
        Pick a turn to look back. <strong>Play from here</strong> lets you try another move without
        changing your game.
      </div>
    </>
  )
}
