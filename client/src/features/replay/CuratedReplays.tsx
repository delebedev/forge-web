import { lazy, Suspense, useSyncExternalStore } from 'react'
import { WIDE_TABLE_QUERY } from '@features/match/tabletop/wide-table'
import { cardPicture } from '@shared/cards/card-picture'
import { LANDING_GAME } from './curated-replays'
import still from './landing-board.webp'
import styles from './CuratedReplays.module.css'

const Game = lazy(() =>
  import('./ReplayView').then(
    ({ ReplayView }) => ({
      default: ({ active }: { active: boolean }) => (
        <ReplayView curated={LANDING_GAME} active={active} />
      ),
    }),
    // The page's words and buttons must not depend on the board arriving.
    () => ({ default: BoardStill }),
  ),
)

/** A table of four needs a laptop's room. Below it neither the board nor the game is downloaded. */
const room = () => matchMedia(WIDE_TABLE_QUERY)

function watchRoom(changed: () => void) {
  const query = room()
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

/** The landing's recorded game, or a picture of a board on a small screen; `active` false holds the game still. */
export function CuratedReplays({ active }: { active: boolean }) {
  const roomy = useSyncExternalStore(watchRoom, () => room().matches)
  return (
    <section className={styles.viewer} aria-label="Continuous gameplay">
      <div className={styles.board}>
        {roomy ? (
          <Suspense fallback={null}>
            <Game active={active} />
          </Suspense>
        ) : (
          <BoardStill />
        )}
      </div>
    </section>
  )
}

function BoardStill() {
  return (
    <img
      className={styles.still}
      src={cardPicture(still, 780, 1180)}
      alt="A Commander game in Forge Web"
    />
  )
}
