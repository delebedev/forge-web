import type { DecklistChecker } from '@shared/cards/parse-decklist'
import { DeckScreen } from './DeckScreen'
import { SavedDeckScreen, playedDeck } from './SavedDeckScreen'
import type { SavedDeck } from './deck-value'
import { decksStore } from './decks-store'
import type { OpenedDeckList } from './use-deck-list-import'

export function ImportedDeckReview({
  opened,
  back,
  checker,
  onBack,
  onPlay,
  onChange,
  onDeleted,
}: {
  opened: OpenedDeckList
  back: string
  checker?: DecklistChecker
  onBack: () => void
  onPlay: (deck: SavedDeck) => void
  onChange: (list: OpenedDeckList) => void
  onDeleted?: () => void
}) {
  const { deck, session, fixed, startsOpen } = opened
  const props = { back, onBack, startsOpen, fixed }
  return session ? (
    <SavedDeckScreen
      {...props}
      key={session.key}
      session={session}
      onPlay={onPlay}
      onDuplicate={(copy) => onChange({ ...opened, session: decksStore.create(copy) })}
      onDelete={async () => {
        const deleted = await decksStore.remove(session)
        if (deleted) {
          onDeleted?.()
        }
        return deleted
      }}
    />
  ) : (
    <DeckScreen
      {...props}
      deck={deck}
      about="For this table only"
      checker={checker}
      onChange={(update) => onChange({ ...opened, deck: update(deck) })}
      onPlay={() => onPlay(playedDeck(deck, 'table'))}
    />
  )
}
