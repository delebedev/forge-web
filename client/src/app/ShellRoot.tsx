/**
 * The app's single root: it dispatches on `router.route` and decides which
 * views get the shell chrome around them.
 *
 * `game`, `replay`, `match`, `decks`, `limited` and `challenges` render inside
 * `AppShell`. An account deck opens after sign-in. Guests keep decks and pools locally.
 * `/decks` itself and the ready-made decks are open to everyone.
 *
 * `dev`, `landing`, `about`, `privacy`, `login`, `changelog`, and `not-found` render standalone.
 */

import { LANDING_GAME } from '@features/replay/curated-replays'
import { tableInvite } from '@shared/table-invite'
import { followLoadingMessages } from '@shared/loading-messages'
import { loadPage } from '@shared/release/load-page'
import { greSession } from '@engine/runtime/gre-session'
import { useRouter } from '@shared/router'
import { DecksView } from '@features/decks/DecksView'
import { isBrowserDeck } from '@features/decks/browser-decks'
import { isReadyMadeDeck } from '@features/decks/ready-made-decks'
import { LandingPage, type LandingScreen } from '@features/landing/LandingPage'
import { PlaytestPage } from '@features/playtest/PlaytestPage'
import { AboutPage } from '@features/about/AboutPage'
import { PrivacyPage } from '@features/about/PrivacyPage'
import { ChangelogRoute } from '@features/changelog/ChangelogRoute'
import { LoginPage } from '@features/auth/LoginPage'
import { NotFoundPage } from '@features/not-found/NotFoundPage'
import { PuzzleHome } from '@features/challenges/PuzzleHome'
import { ChallengesView } from '@features/challenges/ChallengesView'
import { PageLoadRetry } from './PageLoadRetry'
import { PUBLIC_SCREENS } from './routes'
import { AppShell } from '@shell/AppShell'
import { ReloadNotice } from '@shell/ReloadNotice'
import { InstallSuggestion } from '@shared/pwa/InstallSuggestion'
import { ResumeOffer } from '@shell/ResumeOffer'
import noticeStyles from '@shared/ui/BottomNotice.module.css'
import { lazy, Suspense, useEffect } from 'react'
import { GameSetupRoute } from '@features/game-setup/GameSetupRoute'
import { LimitedRoute } from '@features/limited/LimitedRoute'
import { useAuthSnapshot } from '@shared/auth/hooks'

// The board comes with the first page that needs it, so the landing on a phone never downloads it.
const loadMatch = () => import('@features/match/MatchRoute')
const retry = () => ({ default: PageLoadRetry })
const Table = lazy(() => loadPage(() => import('@features/table/table-route')).catch(retry))
const MatchRoute = lazy(() =>
  loadPage(loadMatch).then((module) => ({ default: module.MatchRoute }), retry),
)
const LinkedPosition = lazy(() =>
  loadPage(() => import('@features/challenges/LinkedPosition')).catch(retry),
)
const BrowserChallenge = lazy(() =>
  loadPage(() => import('@features/challenges/BrowserChallenge')).then(
    (module) => ({ default: module.BrowserChallenge }),
    retry,
  ),
)
const Replay = lazy(() =>
  import('@features/replay/Replay').then((module) => ({ default: module.Replay })),
)

const BoardReview =
  import.meta.env.MODE === 'board-review' ? lazy(() => import('@features/dev/BoardReview')) : null
const DevLoader =
  import.meta.env.DEV || import.meta.env.MODE === 'board-review'
    ? lazy(() =>
        import('@features/dev/DevLoader').then((module) => ({ default: module.DevLoader })),
      )
    : null

/** Ready-made decks, decks kept in this browser and one just being made. */
const opensWithoutAccount = (deckId: string) =>
  isReadyMadeDeck(deckId) || isBrowserDeck(deckId) || deckId === 'new'

export function ShellRoot() {
  const router = useRouter()
  useEffect(followLoadingMessages, [])
  const { route } = router
  if (tableInvite) {
    return (
      <Suspense fallback={null}>
        <Table code={tableInvite.code} as={tableInvite.as} unavailable={<NotFoundPage />}>
          {route !== 'table' && <ShellRoute />}
        </Table>
        <div className={noticeStyles.notices}>
          <ResumeOffer onDemand />
        </div>
      </Suspense>
    )
  }
  // Any route can be left open across a release, challenges outside the shell included. Friends
  // games run their own engine outside the game session, so the notice cannot tell when one is
  // being played there; it stays off those routes.
  const friends = route === 'friends' || route === 'table'
  return (
    <>
      <ShellRoute />
      {!friends &&
        route !== 'published-replay' &&
        route !== 'position' &&
        route !== 'board-review' && (
          <div className={noticeStyles.notices} data-play={route === 'game' || undefined}>
            <ReloadNotice />
            <ResumeOffer
              onDemand={route === 'match' || route === 'browser-challenge'}
              fallback={<InstallSuggestion key={router.path} route={route} />}
            />
          </div>
        )}
    </>
  )
}

function ShellRoute() {
  const router = useRouter()
  const auth = useAuthSnapshot()
  const { navigate } = router
  const deckId = router.params['deckId']
  const retiredDeck =
    router.route === 'decks' && deckId?.startsWith('precon:') && !isReadyMadeDeck(deckId)

  useEffect(() => {
    if (retiredDeck) {
      navigate('/decks', true)
    }
  }, [navigate, retiredDeck])

  // A game starts from setup, so the board is there before it is needed.
  useEffect(() => {
    if (router.route === 'game') {
      void loadMatch().catch(() => {})
    }
  }, [router.route])

  if (router.route === 'playtest') {
    return <PlaytestPage />
  }
  if (PUBLIC_SCREENS.includes(router.route)) {
    return (
      <LandingPage
        screen={router.route as LandingScreen}
        login={<LoginPage />}
        about={router.route === 'privacy' ? <PrivacyPage /> : <AboutPage />}
      />
    )
  }
  if (router.route === 'friends' || router.route === 'table') {
    const code = router.route === 'friends' ? undefined : location.hash.slice(1)
    const canUseSavedDecks = auth.isAuthenticated && !auth.guest
    return (
      <Suspense fallback={null}>
        <Table
          key={code ?? 'open'}
          code={code}
          as={Number(router.query.get('as')) || 1}
          canUseSavedDecks={canUseSavedDecks}
          unavailable={<NotFoundPage />}
        />
      </Suspense>
    )
  }
  if (router.route === 'changelog') {
    return <ChangelogRoute />
  }
  if (router.route === 'not-found') {
    return <NotFoundPage />
  }
  if (router.route === 'position') {
    return (
      <Suspense fallback={null}>
        <LinkedPosition key={location.hash} hash={location.hash} />
      </Suspense>
    )
  }
  if (router.route === 'browser-challenge') {
    const id = router.params['challengeId'] ?? ''
    return (
      <Suspense fallback={null}>
        <BrowserChallenge challengeId={id} />
      </Suspense>
    )
  }
  if (router.route === 'board-review' && BoardReview) {
    return (
      <Suspense fallback={null}>
        <BoardReview moment={router.query.get('moment')} />
      </Suspense>
    )
  }
  if (router.route === 'dev' && DevLoader) {
    return (
      <Suspense fallback={null}>
        <DevLoader
          puzzleId={router.params['puzzleId']}
          deckQuery={router.query.get('deck') ?? undefined}
        />
      </Suspense>
    )
  }
  if (router.route === 'published-replay') {
    return (
      <Suspense fallback={null}>
        <Replay curated={LANDING_GAME} />
      </Suspense>
    )
  }
  if (router.route === 'replay' && !import.meta.env.DEV) {
    return <NotFoundPage />
  }

  // Routes that depend on the account wait for the session to resolve. Limited reads the
  // player id on mount and does not retry, and Decks would first show a player the guest page.
  if (router.route === 'decks' || router.route === 'limited') {
    if (retiredDeck || (!auth.ready && !auth.isAuthenticated)) {
      return null
    }
    const needsSignIn =
      deckId && !opensWithoutAccount(deckId) && (!auth.isAuthenticated || auth.guest)
    if (needsSignIn) {
      return <LandingPage screen="login" login={<LoginPage />} about={<AboutPage />} />
    }
  }

  return (
    <AppShell onLeaveMatch={() => void greSession.leave()}>
      {router.route === 'game' && <GameSetupRoute />}
      <Suspense fallback={null}>
        {router.route === 'replay' && <Replay />}
        {router.route === 'match' && <MatchRoute />}
      </Suspense>
      {router.route === 'decks' && <DecksView initialDeckId={router.params['deckId']} />}
      {router.route === 'limited' && <LimitedRoute />}
      {router.route === 'puzzles' && <PuzzleHome />}
      {router.route === 'challenges' && (
        <ChallengesView challengeId={router.params['challengeId']} />
      )}
    </AppShell>
  )
}
