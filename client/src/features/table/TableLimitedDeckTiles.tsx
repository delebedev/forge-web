import { useEffect, useState } from 'react'
import { DeckTile } from '@features/decks/DeckTile'
import { useCardIndex } from '@features/decks/use-card-index'
import { limitedDeckDetail } from '@features/limited/limited-deck-detail'
import { listCourses, type Course, type CourseDocument } from '@shared/api/course-records'
import type { DeckDetail } from '@shared/api/contracts'
import { useAuthSnapshot } from '@shared/auth/hooks'
import type { CardIndex } from '@shared/cards/card-index'
import { BASIC_LAND_NAMES } from '@shared/cards/deck-builder'

type SavedCourse = Course & { document: { deck: NonNullable<CourseDocument['deck']> } }

export async function listTableLimitedCourses(): Promise<SavedCourse[]> {
  return (await listCourses()).filter(
    (course): course is SavedCourse => course.document.deck !== null,
  )
}

export function tableCourseDeck(
  { eventName, document }: SavedCourse,
  index: CardIndex | null = null,
): DeckDetail {
  const kind = document.kind === 'draft' ? 'Draft' : 'Sealed'
  const sets = (document.packSets ?? [document.set]).map(
    (code) => index?.sets.find((set) => set.code === code)?.name ?? code,
  )
  return limitedDeckDetail(
    `course:${eventName}`,
    `${kind} · ${sets.join(' / ')}`,
    document.deck.mainDeck,
    document.deck.sideboard,
    index,
  )
}

type TileProps = { chosen: DeckDetail | null; onChoose: (deck: DeckDetail) => void }
type CourseResult = { account: string | null } & ({ courses: SavedCourse[] } | { error: true })

/** Saved drafts and sealed pools for the Limited table's deck grid. */
export function TableLimitedDeckTiles(props: TileProps) {
  const { ready, player, guest } = useAuthSnapshot()
  const account = guest ? null : (player?.id ?? null)
  const [result, setResult] = useState<CourseResult | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!ready) {
      return
    }
    let current = true
    void listTableLimitedCourses().then(
      (courses) => current && setResult({ account, courses }),
      () => current && setResult({ account, error: true }),
    )
    return () => {
      current = false
    }
  }, [ready, account, attempt])

  if (!ready || !result || result.account !== account) {
    return <p role="status">Loading saved Limited decks…</p>
  }
  if ('error' in result) {
    return (
      <p role="alert">
        Could not load saved Limited decks.{' '}
        <button
          type="button"
          onClick={() => {
            setResult(null)
            setAttempt((previous) => previous + 1)
          }}
        >
          Try again
        </button>
      </p>
    )
  }
  return result.courses.length > 0 ? <PoolTiles courses={result.courses} {...props} /> : null
}

function PoolTiles({ courses, chosen, onChoose }: TileProps & { courses: SavedCourse[] }) {
  const { index } = useCardIndex()
  return courses.map((course) => {
    const deck = tableCourseDeck(course, index)
    const cover = deck.cards.find((card) => !BASIC_LAND_NAMES.has(card.name)) ?? deck.cards[0]
    return (
      <DeckTile
        key={deck.id}
        name={deck.name}
        cardCount={deck.stats.totalCards}
        cover={cover?.name}
        colors={deck.colors}
        about={`${deck.stats.totalCards} cards`}
        chosen={chosen?.id === deck.id}
        onChoose={() => onChoose(deck)}
      />
    )
  })
}
