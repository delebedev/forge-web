/**
 * AppShell-hosted `/play/limited`. Owns the handlers that turn a saved course
 * into `greSession.startBrowser()`: playing a course's next game and opening its
 * pool for editing. `greSession` navigates to `/match/:gameType`.
 */

import { loadCourse } from '@shared/api/course-records'
import { draftStore } from '@features/limited/draft-store'
import { sealedStore } from '@features/limited/sealed-store'
import { greSession } from '@engine/runtime/gre-session'
import { cancelBrowserStart, startAfterSaveCheck } from '@engine/runtime/browser-start-gate'
import { usePreviousGameNotice } from '@engine/runtime/hooks'
import { useRouter } from '@shared/router'
import { courseMatch, type LimitedMatchLaunch } from './course'
import { LimitedView } from './LimitedView'

async function savedCourse(eventName: string) {
  const course = await loadCourse(eventName)
  if (!course) {
    throw new Error('This course no longer exists.')
  }
  return course
}

/** Launch both course decks locally with the course game they report to. */
async function handlePlayMatch(
  launch: LimitedMatchLaunch,
  mode: 'draft' | 'sealed',
): Promise<void> {
  // The submitted deck is already saved. Consume the automatic launch before offering Resume,
  // so returning to Limited cannot launch it again.
  const store = mode === 'draft' ? draftStore : sealedStore
  store.reset()
  await startAfterSaveCheck(() =>
    greSession.startBrowser({
      ...launch,
      gameType: mode,
      returnPath: `/play/limited?mode=${mode}`,
    }),
  )
}

export function LimitedRoute() {
  const router = useRouter()
  const previousGameNotice = usePreviousGameNotice()
  const mode = router.query.get('mode') === 'sealed' ? 'sealed' : 'draft'

  async function handlePlaySaved(eventName: string): Promise<void> {
    cancelBrowserStart()
    const course = await savedCourse(eventName)
    if (course.document.phase !== 'games') {
      throw new Error('This course has no game to play.')
    }
    await handlePlayMatch(courseMatch(course), course.document.kind)
  }

  async function handleEditSaved(eventName: string): Promise<void> {
    cancelBrowserStart()
    const course = await savedCourse(eventName)
    const store = course.document.kind === 'sealed' ? sealedStore : draftStore
    await store.editCourse(course)
    router.navigate(`/play/limited?mode=${course.document.kind}`)
  }

  return (
    <LimitedView
      mode={mode}
      previousGameNotice={previousGameNotice}
      onSetupChange={cancelBrowserStart}
      onPlaySaved={handlePlaySaved}
      onPlayMatch={handlePlayMatch}
      onEditSaved={(eventName) =>
        void handleEditSaved(eventName).catch((err: unknown) =>
          (mode === 'sealed' ? sealedStore : draftStore).setError(
            err instanceof Error ? err.message : 'Could not open this course',
          ),
        )
      }
    />
  )
}
