import { tableInvite } from '@shared/table-invite'
import { trackFriendClick } from '@shared/observability/analytics'
import { SettingsButton } from '@features/match/board/BoardSettings'
import { InstallGuide, requestInstall } from '@shared/pwa/InstallGuide'
import { useInstallPlatform } from '@shared/pwa/install'
import { useState, useMemo, type MouseEvent, type ReactNode } from 'react'
import { SiteHeader } from './SiteHeader'
import { Menu } from '@shared/ui/Menu'
import { useRouter } from '@shared/router'
import { cx } from '@shared/react/cx'
import { feedbackForm, prepareBugReport } from '@shared/feedback'
import { authStore } from '@shared/auth/auth'
import { useAuthSnapshot } from '@shared/auth/hooks'
import { useFriendAvailability } from '@features/friends/use-friend-availability'
import { useBoardSnapshot, useGreSessionSnapshot } from '@engine/runtime/hooks'
import styles from './LobbyHeader.module.css'
import { useWhatsNew } from '@features/whats-new/WhatsNewController'

export function LobbyHeader({ tableAction }: { tableAction?: ReactNode }) {
  const [installOpen, setInstallOpen] = useState(false)
  const installPlatform = useInstallPlatform()
  const router = useRouter()
  const auth = useAuthSnapshot()
  const board = useBoardSnapshot()
  const session = useGreSessionSnapshot()
  const { openWhatsNew } = useWhatsNew()
  // Entering a private table replaces the document and its solo game worker.
  const returnToGame =
    session.config?.matchId && board.connected && !board.gameOver ? router.lastMatchPath : null
  const tablePath = tableInvite?.path
  const seated = !!tableAction || !!tablePath
  const onFriends = router.route === 'friends'
  const friendsAvailable = useFriendAvailability(!seated && !returnToGame && !onFriends)
  // A second activity needs its own game runtime and must not replace this seat.
  const separate = seated ? { target: '_blank', rel: 'noopener' } : { onClick: follow }
  const onDecks = router.route === 'decks'
  const reportDeckId = onDecks ? router.params['deckId'] : undefined
  const report = useMemo(
    () =>
      prepareBugReport({
        source: 'header',
        accountId: auth.player?.id,
        deckId: reportDeckId,
      }),
    [auth.player?.id, reportDeckId],
  )
  function follow(e: MouseEvent<HTMLAnchorElement>) {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return
    }
    e.preventDefault()
    router.navigate(e.currentTarget.getAttribute('href')!)
  }
  const accountAction = auth.isAuthenticated ? (
    <button type="button" onClick={() => void authStore.logout(tablePath)}>
      Sign out
    </button>
  ) : (
    <a
      href={onDecks ? `/login?returnTo=${encodeURIComponent(router.path)}` : '/login'}
      {...separate}
    >
      Sign in
    </a>
  )
  const draftLink = (
    <a
      href="/play/limited?mode=draft"
      {...separate}
      aria-current={router.route === 'limited' ? 'page' : undefined}
    >
      Draft
    </a>
  )
  const friendLink = (onFriends || friendsAvailable) && (
    <a
      href="/play/friends"
      aria-current={onFriends ? 'page' : undefined}
      onClick={onFriends ? follow : () => trackFriendClick('navigation')}
    >
      Play with a friend
    </a>
  )
  return (
    <SiteHeader className={styles.header} onNavigate={follow}>
      <nav className={styles.navigation} aria-label="Main navigation">
        <a
          href="/play/game"
          onClick={follow}
          aria-current={!tableAction && router.route === 'game' ? 'page' : undefined}
        >
          Play
        </a>
        <a
          href="/puzzles"
          aria-current={router.route === 'puzzles' ? 'page' : undefined}
          {...separate}
        >
          Puzzles
        </a>
        <a href="/decks" onClick={follow} aria-current={onDecks ? 'page' : undefined}>
          Decks
        </a>
        <div className={styles.wide}>{draftLink}</div>
        <div className={cx(styles.wide, styles.landscapeFriend)}>{friendLink}</div>
      </nav>
      <div className={styles.utilities}>
        {tableAction}
        {tablePath && router.route !== 'table' && (
          <button
            type="button"
            className={styles.utilityAction}
            onClick={() => router.navigate(tablePath)}
          >
            Return to table
          </button>
        )}
        {returnToGame && (
          <a href={returnToGame} onClick={follow}>
            Return to game
          </a>
        )}
        {installOpen && installPlatform && (
          <InstallGuide platform={installPlatform} onClose={() => setInstallOpen(false)} />
        )}
        <Menu label="More">
          {!seated && !returnToGame && installPlatform && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                void requestInstall('menu', installPlatform, () => setInstallOpen(true))
              }}
            >
              Install Forge
            </button>
          )}
          <div className={styles.compact}>{draftLink}</div>
          <div className={cx(styles.compact, styles.menuFriend)}>{friendLink}</div>
          <button type="button" aria-haspopup="dialog" onClick={() => feedbackForm.open(report)}>
            Feedback
          </button>
          <div className={styles.compact}>{accountAction}</div>
          <button type="button" onClick={openWhatsNew}>
            What's new
          </button>
          <a href="https://forgeweb.app/blog/" target="_blank" rel="noopener noreferrer">
            Blog
          </a>
          <a href="/about" {...separate}>
            About
          </a>
          {import.meta.env.DEV && (
            <a href="/challenges" {...separate}>
              Challenges
            </a>
          )}
        </Menu>
        <SettingsButton />
        <div className={styles.wide}>
          {auth.isAuthenticated ? (
            <Menu label="Account">
              <span>{auth.player?.name ?? 'Player'}</span>
              {accountAction}
            </Menu>
          ) : (
            accountAction
          )}
        </div>
      </div>
    </SiteHeader>
  )
}
