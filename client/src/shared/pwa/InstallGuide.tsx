import { markInstallSeen, prepareLaunchImage } from './install'
import { EVENTS, track } from '@shared/observability/analytics'
import { Modal } from '@shared/ui/Modal'
import styles from './install.module.css'

export function InstallGuide({ onClose }: { onClose: () => void }) {
  return (
    <Modal open title="Install Forge" maxWidth="410px" onClose={onClose} zIndex={1100}>
      <div className={styles.guide}>
        <p>
          <img
            onLoad={(event) => prepareLaunchImage(event.currentTarget)}
            src="/icon-512.png?v=clay"
            alt=""
            width="52"
            height="52"
          />
          Open Play directly from your Home Screen.
        </p>
        <ol>
          <li>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 8H5v13h14V8h-4M12 15V2m-5 5 5-5 5 5" />
            </svg>
            <span>
              Tap <b>Share</b> in Safari. If it’s hidden, tap <b>•••</b> first.
            </span>
          </li>
          <li>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="4" />
              <path d="M7 12h10m-5-5v10" />
            </svg>
            <span>
              Choose <b>Add to Home Screen</b>. Look under <b>View More</b> if needed.
            </span>
          </li>
          <li>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m4 12 5 5 11-11" />
            </svg>
            <span>
              Leave <b>Open as Web App</b> on if shown, then tap <b>Add</b>.
            </span>
          </li>
        </ol>
        <small>Guest decks and saved games may stay in Safari.</small>
      </div>
    </Modal>
  )
}

export function openInstallGuide(source: 'menu' | 'after-game' | 'four-player-setup') {
  markInstallSeen()
  track(EVENTS.INSTALL_GUIDE, { source })
}
