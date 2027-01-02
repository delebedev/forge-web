import { cx } from '@shared/react/cx'
import styles from './TopBar.module.css'

export function TopBarUserControls({
  playerName,
  onLogout,
  soundMuted,
  onToggleSound,
}: {
  playerName?: string
  onLogout: () => void
  soundMuted: boolean
  onToggleSound: () => void
}) {
  return (
    <div className={styles.navRight}>
      {playerName && (
        <>
          <span className={styles.userName}>{playerName}</span>
          <button className={styles.navBtn} onClick={onLogout}>
            Logout
          </button>
        </>
      )}
      <button
        className={cx(styles.iconBtn, soundMuted && styles.muted)}
        type="button"
        onClick={onToggleSound}
        aria-label={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
        title={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
      >
        {soundMuted ? '\u{1F507}' : '\u{1F50A}'}
      </button>
    </div>
  )
}
