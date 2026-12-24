/**
 * The app's single root: it dispatches on `router.route` and decides which
 * views get the shell chrome around them.
 *
 * `game`, `replay`, `match`, `decks`, `limited` and `challenges` render inside
 * `AppShell`. Only `decks` and `limited` need an account; without one they show
 * the sign-in prompt in place and return there after sign-in.
 *
 * `dev`, `landing`, `about`, `login`, `roadmap`, `changelog`, and `not-found` render standalone.
 */

import { greSession } from '@engine/runtime/gre-session'
import { useRouter } from '@shared/router'
import { DecksView } from '@features/decks/DecksView'
import { LandingPage } from '@features/landing/LandingPage'
import { AboutPage } from '@features/about/AboutPage'
import { RoadmapPage } from '@features/roadmap/RoadmapPage'
import { ChangelogRoute } from '@features/changelog/ChangelogRoute'
import { LoginPage } from '@features/auth/LoginPage'
import { NotFoundPage } from '@features/not-found/NotFoundPage'
import { ChallengesView } from '@features/challenges/ChallengesView'
import { BrowserChallenge } from '@features/challenges/BrowserChallenge'
import { AppShell } from '@shell/AppShell'
import { ReloadNotice } from '@shell/ReloadNotice'
import { ResumeOffer } from '@shell/ResumeOffer'
import noticeStyles from '@shell/ReloadNotice.module.css'
import { lazy, Suspense } from 'react'
import { GameSetupRoute } from '@features/game-setup/GameSetupRoute'
import { LimitedRoute } from '@features/limited/LimitedRoute'
import { MatchRoute } from '@features/match/MatchRoute'
import { ReplayView } from '@features/replay/ReplayView'
import { CuratedWatch } from '@features/replay/CuratedWatch'
import { useAuthSnapshot } from '@shared/auth/hooks'

const Friends = lazy(() => import('@features/friends/Friends'))
const Table = lazy(() => import('@features/table/table-route'))

const BoardReview =
  import.meta.env.MODE === 'board-review' ? lazy(() => import('@features/dev/BoardReview')) : null
const DevLoader =
  import.meta.env.DEV || import.meta.env.MODE === 'board-review'
    ? lazy(() =>
        import('@features/dev/DevLoader').then((module) => ({ default: module.DevLoader })),
      )
    : null

export function ShellRoot() {
  const router = useRouter()
  const { route } = router
  // Any route can be left open across a release, challenges outside the shell included. Friends
  // games run their own engine outside the game session, so the notice cannot tell when one is
  // being played there; it stays off those routes.
  const friends = ['friends', 'friend', 'table'].includes(route)
  return (
    <>
      <ShellRoute />
      {!friends && route !== 'board-review' && (
        <div className={noticeStyles.notices}>
          <ReloadNotice />
          {router.route !== 'match' && router.route !== 'browser-challenge' && <ResumeOffer />}
        </div>
      )}
    </>
  )
}

function ShellRoute() {
  const router = useRouter()
  const auth = useAuthSnapshot()

  if (router.route === 'landing' || router.route === 'login' || router.route === 'about') {
    return <LandingPage screen={router.route} login={<LoginPage />} about={<AboutPage />} />
  }
  if (['friends', 'friend', 'table'].includes(router.route)) {
    const code = router.route === 'friends' ? undefined : location.hash.slice(1)
    const canUseSavedDecks = auth.isAuthenticated && !auth.guest
    return (
      <Suspense fallback={null}>
        {/* Two-player invites from pages opened before tables had a lobby. In development, no code hosts such a room. */}
        {router.route === 'friend' ? (
          <Friends
            key={code}
            invite={import.meta.env.DEV && !code ? undefined : code}
            canUseSavedDecks={canUseSavedDecks}
            unavailable={<NotFoundPage />}
          />
        ) : (
          <Table
            key={code ?? 'open'}
            code={code}
            as={Number(router.query.get('as')) || 1}
            canUseSavedDecks={canUseSavedDecks}
            unavailable={<NotFoundPage />}
          />
        )}
      </Suspense>
    )
  }
  if (router.route === 'watch') {
    return (
      <CuratedWatch key={router.params['replayId'] ?? 'default'} id={router.params['replayId']} />
    )
  }
  if (router.route === 'roadmap') {
    return <RoadmapPage />
  }
  if (router.route === 'changelog') {
    return <ChangelogRoute />
  }
  if (router.route === 'not-found') {
    return <NotFoundPage />
  }
  if (router.route === 'browser-challenge') {
    const id = router.params['challengeId'] ?? ''
    return <BrowserChallenge challengeId={id} />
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
  if (router.route === 'replay' && !import.meta.env.DEV) {
    return <NotFoundPage />
  }

  // Account routes wait for the session to resolve: their views read the player
  // id on mount and do not retry, so rendering them earlier leaves an empty page.
  if ((router.route === 'decks' || router.route === 'limited') && !auth.isAuthenticated) {
    return auth.ready ? (
      <LandingPage screen="login" login={<LoginPage />} about={<AboutPage />} />
    ) : null
  }

  return (
    <AppShell onLeaveMatch={() => void greSession.leave()}>
      {router.route === 'game' && <GameSetupRoute />}
      {router.route === 'replay' && <ReplayView />}
      {router.route === 'match' && <MatchRoute />}
      {router.route === 'decks' && <DecksView initialDeckId={router.params['deckId']} />}
      {router.route === 'limited' && <LimitedRoute />}
      {router.route === 'challenges' && (
        <ChallengesView challengeId={router.params['challengeId']} />
      )}
    </AppShell>
  )
}
