import { useLayoutEffect, useRef, type ReactNode, type MouseEvent } from 'react'
import { SiteHeader } from '@shell/SiteHeader'
import { useRouter } from '@shared/router'
import { loginReturnPath, signInBackPath, signInHeading } from '@features/auth/login-return'
import { CuratedReplays } from '@features/replay/CuratedReplays'
import '@shell/public-theme.css'
import { cx } from '@shared/react/cx'
import { LandingIntro } from './LandingIntro'
import {
  CommanderIntro,
  COMMANDER_HEADING,
  COMMANDER_SOLO_LABEL,
  COMMANDER_SOLO_PATH,
  INVITE_FRIENDS_LABEL,
} from './CommanderIntro'
import styles from './LandingPage.module.css'
import { trackFriendClick, trackPlayWithoutAccount } from '@shared/observability/analytics'
import { useFriendAvailability } from '@features/friends/use-friend-availability'

export type LandingScreen = 'landing' | 'commander' | 'login' | 'about' | 'privacy'

/** One public shell keeps the replay mounted across the public screens. */
export function LandingPage({
  screen,
  login,
  about,
}: {
  screen: LandingScreen
  login: ReactNode
  about: ReactNode
}) {
  const router = useRouter()
  const signingIn = screen === 'login'
  const returnPath = loginReturnPath(
    router.query.get('returnTo'),
    `${router.path}?${router.query.toString()}`,
  )
  const showingAbout = screen === 'about'
  const reading = showingAbout || screen === 'privacy'
  const commander = screen === 'commander'
  const showingPlay = screen === 'landing' || commander
  const friendsAvailable = useFriendAvailability(showingPlay)
  const main = useRef<HTMLElement>(null)
  // Every screen scrolls in the same element, which must stay mounted for the replay.
  useLayoutEffect(() => {
    if (screen === 'about' && location.hash) {
      const section = document.getElementById(location.hash.slice(1))
      if (section) {
        section.scrollIntoView({ block: 'nearest' })
        section.focus({ preventScroll: true })
        return
      }
    }
    main.current?.scrollTo(0, 0)
  }, [screen])
  function follow(event: MouseEvent<HTMLAnchorElement>): void {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    router.navigate(event.currentTarget.getAttribute('href')!)
  }

  return (
    <div
      className={cx(
        'public-theme',
        styles.page,
        showingPlay && styles.home,
        commander && styles.commander,
      )}
    >
      <SiteHeader onNavigate={follow}>
        <nav className="site-header-links" aria-label="Main navigation">
          {showingPlay && (
            <a href="/puzzles" onClick={follow}>
              Puzzles
            </a>
          )}
          <a
            className={showingPlay ? styles.aboutLink : undefined}
            href={showingAbout ? '/play/game' : '/about'}
            onClick={follow}
          >
            {showingAbout ? 'Play' : 'About'}
          </a>
        </nav>
        {showingPlay && (
          <div className={styles.actions}>
            {friendsAvailable && (
              <a
                className={styles.secondary}
                href="/play/friends"
                onClick={() => trackFriendClick('landing')}
              >
                {commander ? INVITE_FRIENDS_LABEL : 'Play with a friend'}
              </a>
            )}
            {import.meta.env.MODE === 'board-review' && (
              <a className={styles.secondary} href="/dev/board">
                Board review
              </a>
            )}
            <a
              className="public-primary"
              href={commander ? COMMANDER_SOLO_PATH : '/play/game'}
              onClick={follow}
            >
              {commander ? (
                <>
                  <span className={styles.fullPlayLabel}>{COMMANDER_SOLO_LABEL}</span>
                  <span className={styles.shortPlayLabel}>Play solo</span>
                </>
              ) : (
                'Play a game'
              )}
            </a>
          </div>
        )}
      </SiteHeader>
      <main
        ref={main}
        className={cx(
          styles.main,
          signingIn && styles.signIn,
          reading && styles.about,
          screen === 'privacy' && styles.privacy,
        )}
      >
        {signingIn && (
          <section className={styles.form} aria-labelledby="entry-title">
            <a className={styles.back} href={signInBackPath(returnPath)} onClick={follow}>
              Back
            </a>
            <h1 id="entry-title">{signInHeading(returnPath)}</h1>
            <p className={styles.description}>
              An account saves your decks and keeps your draft and sealed runs. Enter your email and
              we’ll send you a sign-in code.
            </p>
            {login}
            <div className={styles.guest}>
              <p>No account needed to play.</p>
              <a
                href="/play/game"
                onClick={(event) => {
                  trackPlayWithoutAccount()
                  follow(event)
                }}
              >
                Play without an account
              </a>
            </div>
          </section>
        )}
        {reading && about}
        <div className={styles.match} hidden={reading}>
          <CuratedReplays active={!reading} />
        </div>
      </main>
      {/* About ends with the full notice. */}
      {!showingAbout && (
        <footer className={styles.notice}>
          {showingPlay && (
            <div className={styles.words}>
              <h1>{commander ? COMMANDER_HEADING : 'Play Magic in your browser'}</h1>
              {commander ? (
                <>
                  <CommanderIntro />
                  <p className={styles.shortIntro}>
                    Face three computer opponents or invite friends.
                    <br />
                    Free for 2–4 players. No account needed.
                  </p>
                </>
              ) : (
                <LandingIntro follow={follow} />
              )}
              <div className={styles.mobileAbout}>
                <a href="/about" onClick={follow}>
                  About
                </a>
                {commander && (
                  <a className={styles.compactPuzzles} href="/puzzles" onClick={follow}>
                    Puzzles
                  </a>
                )}
                {import.meta.env.MODE === 'board-review' && <a href="/dev/board">Board review</a>}
              </div>
            </div>
          )}
          Not affiliated with or endorsed by Wizards of the Coast.
        </footer>
      )}
    </div>
  )
}
