import type { DecklistChecker } from '@shared/cards/parse-decklist'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { MAX_DECK_NAME_LENGTH } from '@contract/wire-schemas'
import { cx } from '@shared/react/cx'
import { Button } from '@shared/ui/Button'
import { Menu } from '@shared/ui/Menu'
import { RenameForm } from '@shared/ui/RenameForm'
import { Segmented } from '@shared/ui/Segmented'
import { AddCards, type SpellingFix } from './AddCards'
import { CardRow, useCardPreview } from './CardRow'
import {
  DECK_SIZES,
  deckKind,
  drop,
  fillWithLands,
  isUnknown,
  lead,
  mainCount,
  putIn,
  stepDown,
  takeOut,
} from './deck-changes'
import { cardCount, columnsFor, deckPiles, GAP, pileColumns, type Pile } from './deck-piles'
import { ListBracket } from './DeckBracket'
import { checkedDeck } from './deck-editing'
import { useDeckProblems } from './deck-problems'
import type { DeckContent, LibraryCard } from './deck-value'
import { useCardIndex } from './use-card-index'
import styles from './DeckScreen.module.css'

type Sort = 'mana' | 'type'

const onResize = (listener: () => void) => {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}
const useWindowWidth = () => useSyncExternalStore(onResize, () => window.innerWidth)

/**
 * Covers the page, which stays as it was underneath. Escape and Back both leave, and focus returns
 * to where it was.
 */
function FullScreen({
  label,
  onBack,
  children,
}: {
  label: string
  onBack: () => void
  children: ReactNode
}) {
  const screen = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const app = document.getElementById('app')
    const nav = app?.querySelector('nav[aria-label="Main navigation"]')
    const page = nav ? app?.querySelector('main') : app
    const align = () => {
      if (nav && page && screen.current) {
        screen.current.style.top = page.getBoundingClientRect().top + 'px'
      }
    }
    align()
    const resize = new ResizeObserver(align)
    if (nav && page) {
      resize.observe(page)
    }
    const before = document.activeElement as HTMLElement | null
    page?.setAttribute('inert', '')
    screen.current?.focus()
    return () => {
      resize.disconnect()
      page?.removeAttribute('inert')
      before?.focus?.({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      // An open menu or a name being changed takes Escape first.
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role=dialog][data-open], dialog[open]')
      ) {
        onBack()
      }
    }
    function follow(event: MouseEvent) {
      const link =
        event.target instanceof Element && event.target.closest('nav a[aria-current=page]')
      if (
        link &&
        !event.button &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.altKey
      ) {
        event.preventDefault()
        event.stopPropagation()
        onBack()
      }
    }
    document.addEventListener('click', follow, true)
    window.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('click', follow, true)
      window.removeEventListener('keydown', escape)
    }
  }, [onBack])
  return createPortal(
    <div
      ref={screen}
      className={cx('public-theme', styles.screen)}
      data-deck-screen=""
      role="region"
      aria-label={label}
      tabIndex={-1}
    >
      {children}
    </div>,
    document.body,
  )
}

/** What stands above the deck on every state of the screen. */
export function DeckScreenFrame({
  back,
  onBack,
  label,
  title,
  about,
  controls,
  note,
  children,
}: {
  /** Where Back leads. */
  back: string
  onBack: () => void
  label: string
  title: ReactNode
  about?: ReactNode
  controls?: ReactNode
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <FullScreen label={label} onBack={onBack}>
      <header className={styles.header}>
        <Button variant="secondary" size="compact" onClick={onBack}>
          ← {back}
        </Button>
        <div className={styles.title}>
          {title}
          {about && <p>{about}</p>}
        </div>
        {controls}
      </header>
      {note}
      <div className={styles.body}>{children}</div>
    </FullScreen>
  )
}

/** Keeps every pile in its column while the deck changes, until the columns themselves do. */
function usePlacement(piles: Pile[], columns: number, key: string): number[] {
  const [placed, setPlaced] = useState({ key: '', at: [] as number[] })
  if (placed.key !== key) {
    const next = { key, at: pileColumns(piles, columns) }
    setPlaced(next)
    return next.at
  }
  return placed.at
}

/** A deck on a screen of its own, to look at and, with [onChange], to build. */
export function DeckScreen({
  deck,
  about,
  back,
  onBack,
  fixed: spellings = [],
  checker,
  startsOpen = false,
  note,
  menu,
  actions,
  onChange,
  onRename,
  onPlay,
  playLabel = 'Play',
}: {
  deck: DeckContent
  /** What to say under the name besides the format. */
  about: ReactNode
  back: string
  onBack: () => void
  fixed?: SpellingFix[]
  /** Opens Add cards at once, for a pool or a list with something left to settle. */
  checker?: DecklistChecker
  startsOpen?: boolean
  note?: ReactNode
  /** What the press on the name offers. */
  menu?: ReactNode
  /** Controls of a deck that stays as it is. */
  actions?: ReactNode
  onChange?: (update: (deck: DeckContent) => DeckContent) => void
  onRename?: (name: string) => void
  onPlay?: () => void
  playLabel?: string
}) {
  const { index, failed, retry } = useCardIndex()
  const [sort, setSort] = useState<Sort>('mana')
  const [adding, setAdding] = useState(startsOpen)
  const [fixed, setFixed] = useState(spellings)
  const [out, setOut] = useState<LibraryCard[]>([])
  const [oneCommander, setOneCommander] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [changed, setChanged] = useState(false)
  const piles = useRef<HTMLDivElement>(null)
  const preview = useCardPreview()
  const width = useWindowWidth()

  const kind = deckKind(deck)
  const building = adding && onChange !== undefined
  const problems = useDeckProblems(
    deck,
    index,
    onChange !== undefined && kind !== 'limited',
    checker,
  )
  const editable = Boolean(onChange)
  useEffect(() => {
    if (!changed && problems.count && editable) {
      setAdding(true)
    }
  }, [changed, problems.count, editable])
  const size = DECK_SIZES[kind]
  const count = mainCount(deck)
  const missing = size - count
  const fits = kind === 'commander' ? missing === 0 : missing <= 0

  const { columns: all, column } = columnsFor(width)
  // Add cards takes the place of one column of piles.
  const columns = building && width >= 600 ? all - 1 : all
  const main = deckPiles(
    deck.cards.filter((card) => !index || !isUnknown(card)),
    sort,
    columns,
  )
  const commanders = deck.commandZone.map((card) => card.name).join('|')
  const at = usePlacement(main, columns, [sort, columns, commanders].join('/'))
  // While cards are added the sideboard is in that column, and a draft pool is only there.
  const side: Pile<LibraryCard> | null =
    !building && (!editable || kind !== 'limited') && deck.sideboard.length
      ? { key: 'Sideboard', label: 'Sideboard', cards: deck.sideboard }
      : null

  useEffect(() => {
    piles.current?.querySelector('[data-flash]')?.scrollIntoView({ block: 'nearest' })
  }, [flash, deck])

  function change(update: (deck: DeckContent) => DeckContent) {
    setChanged(true)
    preview.hide()
    onChange?.(update)
  }
  function add(card: LibraryCard, instead?: string) {
    const canLead = index?.card(card.name)?.canBeCommander
    change((now) => {
      const cleared = instead ? drop(now, instead) : now
      // The first card that can lead a deck still without one is the reason it was looked up.
      return problems.commanders?.length === 0 && canLead && !instead
        ? { ...cleared, commandZone: [card] }
        : putIn(cleared, card)
    })
    setOut((now) => now.filter((other) => other.name !== card.name))
    setFlash(card.name)
  }
  function remove(card: LibraryCard) {
    if (deck.commandZone.some((other) => other.name === card.name)) {
      change((now) => stepDown(now, card))
      setOneCommander(false)
      return
    }
    change((now) => takeOut(now, card))
    if (kind === 'commander' && !/^Basic /.test(card.typeLine ?? '')) {
      setOut((now) => [
        { ...card, quantity: 1 },
        ...now.filter((other) => other.name !== card.name),
      ])
    }
    setFlash(null)
  }
  function choose(card: LibraryCard) {
    change((now) => lead(now, card))
    setFlash(card.name)
  }
  function toggleAdding() {
    preview.unpin()
    setFlash(null)
    setChanged(true)
    setFixed([])
    setAdding(!building)
  }

  const row =
    (pile: Pile<LibraryCard>, whole: 'last' | 'all') => (card: LibraryCard, i: number) => {
      const moves = building && (pile.key !== 'Commander' || kind === 'commander')
      return (
        <CardRow
          key={card.name}
          card={card}
          whole={whole === 'all' || i === pile.cards.length - 1}
          problem={problems.cards.get(card.name)}
          flash={flash === card.name}
          label={moves ? `Take out ${card.name}` : card.name}
          preview={preview}
          onPress={(element) => (moves ? remove(card) : preview.pin(card, element))}
        />
      )
    }
  const section = (pile: Pile<LibraryCard>, whole: 'last' | 'all' = 'last') => (
    <section key={pile.key} className={styles.pile} aria-label={pile.label}>
      <h3>
        {pile.label} <span>{cardCount(pile.cards) || ''}</span>
      </h3>
      <ul>{pile.cards.map(row(pile, whole))}</ul>
    </section>
  )
  const needsCommander = problems.commanders !== null && onChange !== undefined

  return (
    <DeckScreenFrame
      label={deck.name}
      back={back}
      onBack={onBack}
      title={
        renaming && onRename ? (
          <RenameForm
            name={deck.name}
            label="Deck name"
            maxLength={MAX_DECK_NAME_LENGTH}
            valid={(draft) => draft.trim() || null}
            onSave={onRename}
            onClose={() => setRenaming(false)}
          />
        ) : menu ? (
          <h2>
            <Menu
              label={`${deck.name}: deck actions`}
              trigger={
                <button type="button" className={styles.name}>
                  <span>{deck.name}</span>
                </button>
              }
            >
              {onRename && (
                <button type="button" onClick={() => setRenaming(true)}>
                  Rename
                </button>
              )}
              {menu}
            </Menu>
          </h2>
        ) : (
          <h2 className={styles.name}>{deck.name}</h2>
        )
      }
      about={
        <>
          {about}
          {kind === 'commander' && fits && !problems.pending && !problems.count && !checker && (
            <>
              {' · '}
              <ListBracket text={checkedDeck(deck).text} />
            </>
          )}
        </>
      }
      controls={
        <>
          <Segmented
            label="Sort cards by"
            value={sort}
            options={{ mana: 'Mana value', type: 'Type' }}
            onChange={(next) => {
              setFlash(null)
              setSort(next)
            }}
          />
          <span className={styles.count} data-short={fits ? undefined : ''}>
            {fits && kind !== 'commander' ? `${count} cards` : `${count}/${size}`}
          </span>
          {actions}
          {onChange && (
            <Button
              variant="secondary"
              size="compact"
              aria-expanded={building}
              onClick={toggleAdding}
            >
              {building ? 'Done' : problems.count ? `Fix ${problems.count}` : 'Add cards'}
            </Button>
          )}
          {onPlay && (
            <Button
              size="compact"
              disabled={!fits || problems.count > 0 || problems.pending}
              onClick={onPlay}
            >
              {playLabel}
            </Button>
          )}
        </>
      }
      note={
        <>
          {note}
          {failed && (
            <p role="alert" className={styles.note}>
              The cards did not load.{' '}
              <Button variant="secondary" size="compact" onClick={retry}>
                Try again
              </Button>
            </p>
          )}
        </>
      }
    >
      <div
        ref={piles}
        className={styles.piles}
        style={{ '--column': `${column}px`, gap: GAP } as CSSProperties}
        onClick={preview.unpin}
      >
        {Array.from({ length: columns }, (_, place) => (
          <div key={place} className={styles.column} data-column="">
            {place === 0 && (deck.commandZone.length > 0 || needsCommander) && (
              <>
                {section({ key: 'Commander', label: 'Commander', cards: deck.commandZone }, 'all')}
                {needsCommander && (
                  <button type="button" className={styles.place} onClick={() => setAdding(true)}>
                    Choose a commander
                  </button>
                )}
              </>
            )}
            {main.filter((_, i) => at[i] === place).map((pile) => section(pile))}
            {side && place === columns - 1 && section(side)}
          </div>
        ))}
      </div>
      {building && (
        <div style={{ '--column': `${column}px`, display: 'contents' } as CSSProperties}>
          <AddCards
            deck={deck}
            index={index}
            problems={problems}
            fixed={fixed}
            out={out}
            missing={missing}
            oneCommander={oneCommander}
            preview={preview}
            onAdd={add}
            onTakeOut={remove}
            onDrop={(name) =>
              change((now) =>
                now.sideboard.some((card) => card.name === name)
                  ? { ...now, sideboard: now.sideboard.filter((card) => card.name !== name) }
                  : drop(now, name),
              )
            }
            onLead={choose}
            onOneCommander={() => setOneCommander(true)}
            onChangeCommander={() => change((now) => now.commandZone.reduce(stepDown, now))}
            onFill={() => change((now) => fillWithLands(now, size - mainCount(now)))}
          />
        </div>
      )}
      {preview.preview}
    </DeckScreenFrame>
  )
}
