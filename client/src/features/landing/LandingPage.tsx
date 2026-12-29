import { useLayoutEffect, useRef, type ReactNode, type MouseEvent } from 'react'
import { SiteHeader } from '@shell/SiteHeader'
import { useRouter } from '@shared/router'
import { loginReturnPath, signInBackPath, signInHeading } from '@features/auth/login-return'
import { CuratedReplays } from '@features/replay/CuratedReplays'
import '@shell/public-theme.css'
import { cx } from '@shared/react/cx'
import { LandingIntro } from './LandingIntro'
import styles from './LandingPage.module.css'
import { productionFeedbackEnabled } from '@shared/feedback'
import { trackFriendClick, trackPlayWithoutAccount } from '@shared/observability/analytics'
import { useFriendAvailability } from '@features/friends/use-friend-availability'

export type LandingScreen = 'landing' | 'login' | 'about' | 'privacy'

/** One public shell keeps the replay mounted through landing, login, About and Privacy. */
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
  const friendsAvailable = useFriendAvailability(screen === 'landing')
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
    <div className={cx('public-theme', styles.page, screen === 'landing' && styles.home)}>
      <SiteHeader onNavigate={follow}>
        <nav className="site-header-links" aria-label="Main navigation">
          {screen === 'landing' && (
            <a href="/puzzles" onClick={follow}>
              Puzzles
            </a>
          )}
          {showingAbout && (
            <a
              className="site-contact"
              href={
                productionFeedbackEnabled() ? 'https://tally.so/r/obMXDX' : '/about#contact-title'
              }
              target="_blank"
              rel="noopener noreferrer"
            >
              Get in touch
            </a>
          )}
          <a
            className={screen === 'landing' ? styles.aboutLink : undefined}
            href={showingAbout ? '/play/game' : '/about'}
            onClick={follow}
          >
            {showingAbout ? 'Play' : 'About'}
          </a>
        </nav>
        {screen === 'landing' && (
          <div className={styles.actions}>
            {friendsAvailable && (
              <a
                className={styles.secondary}
                href="/play/friends"
                onClick={() => trackFriendClick('landing')}
              >
                Play with a friend
              </a>
            )}
            {import.meta.env.MODE === 'board-review' && (
              <a className={styles.secondary} href="/dev/board">
                Board review
              </a>
            )}
            <a className="public-primary" href="/play/game" onClick={follow}>
              Play a game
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
          {screen === 'landing' && (
            <div className={styles.words}>
              <h1>Play Magic in your browser</h1>
              <LandingIntro follow={follow} />
              <div className={styles.mobileAbout}>
                <a href="/about" onClick={follow}>
                  About
                </a>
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
