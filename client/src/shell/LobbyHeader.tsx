import { trackFriendClick } from '@shared/observability/analytics'
import { SettingsButton } from '@features/match/board/BoardSettings'
import { useMemo, type MouseEvent } from 'react'
import { SiteHeader } from './SiteHeader'
import { Menu } from '@shared/ui/Menu'
import { useRouter } from '@shared/router'
import { feedbackForm, prepareBugReport } from '@shared/feedback'
import { authStore } from '@shared/auth/auth'
import { useAuthSnapshot } from '@shared/auth/hooks'
import { useFriendAvailability } from '@features/friends/use-friend-availability'
import { useBoardSnapshot, useGreSessionSnapshot } from '@engine/runtime/hooks'
import styles from './LobbyHeader.module.css'
import { useWhatsNew } from '@features/whats-new/WhatsNewController'
import { dailyBrowserChallengePath } from '@features/challenges/browser-challenges'
import { hasCompletedDailyPuzzle } from '@features/challenges/daily-progress'

export function LobbyHeader() {
  const router = useRouter()
  const auth = useAuthSnapshot()
  const board = useBoardSnapshot()
  const session = useGreSessionSnapshot()
  const { openWhatsNew } = useWhatsNew()
  const dailyComplete = hasCompletedDailyPuzzle()
  // Entering a private table replaces the document and its solo game worker.
  const returnToGame =
    session.config?.matchId && board.connected && !board.gameOver ? router.lastMatchPath : null
  const onFriends = router.route === 'friends'
  const friendsAvailable = useFriendAvailability(!returnToGame && !onFriends)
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
  return (
    <SiteHeader className={styles.header} onNavigate={follow}>
      <nav className={styles.navigation} aria-label="Main navigation">
        <a
          href="/play/game"
          onClick={follow}
          aria-current={router.route === 'game' ? 'page' : undefined}
        >
          Play
        </a>
        <a href="/decks" onClick={follow} aria-current={onDecks ? 'page' : undefined}>
          Decks
        </a>
        <a
          href="/play/limited?mode=draft"
          onClick={follow}
          aria-current={router.route === 'limited' ? 'page' : undefined}
        >
          Draft
        </a>
        <a className="nav-link-with-badge" href={dailyBrowserChallengePath()} onClick={follow}>
          Daily puzzle
          {dailyComplete && <span className="nav-badge">Done</span>}
        </a>
        {(onFriends || friendsAvailable) && (
          <a
            href="/play/friends"
            aria-current={onFriends ? 'page' : undefined}
            onClick={onFriends ? follow : () => trackFriendClick('navigation')}
          >
            Play with a friend
          </a>
        )}
      </nav>
      <div className={styles.utilities}>
        {returnToGame && (
          <a href={returnToGame} onClick={follow}>
            Return to game
          </a>
        )}
        <Menu label="More">
          <button type="button" onClick={openWhatsNew}>
            What's new
          </button>
          <a href="https://forgeweb.app/blog/" target="_blank" rel="noopener noreferrer">
            Blog
          </a>
          <a href="/about" onClick={follow}>
            About
          </a>
          {import.meta.env.DEV && (
            <a href="/challenges" onClick={follow}>
              Challenges
            </a>
          )}
        </Menu>
        <button
          type="button"
          className={styles.feedback}
          aria-haspopup="dialog"
          onClick={() => feedbackForm.open(report)}
        >
          Feedback
        </button>
        <SettingsButton />
        {auth.isAuthenticated ? (
          <Menu label="Account">
            <span>{auth.player?.name ?? 'Player'}</span>
            <button type="button" onClick={() => void authStore.logout()}>
              Sign out
            </button>
          </Menu>
        ) : (
          <a
            href={onDecks ? `/login?returnTo=${encodeURIComponent(router.path)}` : '/login'}
            onClick={follow}
          >
            Sign in
          </a>
        )}
      </div>
    </SiteHeader>
  )
}
