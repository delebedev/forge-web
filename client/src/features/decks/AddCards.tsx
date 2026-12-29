import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { basicLand, LAND_COLORS } from '@shared/cards/deck-builder'
import { commanderColors } from '@shared/cards/commander'
import type { CardIndex } from '@shared/cards/card-index'
import { trackDeckSearch } from '@shared/observability/analytics'
import { TextField } from '@shared/ui/Field'
import { CardRow, type CardPreview } from './CardRow'
import {
  cardToAdd,
  catalogCards,
  commanderColorChoices,
  landChoices,
  matchingCards,
  stillOffered,
  type CardToAdd,
} from './cards-to-add'
import { ColorFilter } from './DeckColors'
import { deckKind } from './deck-changes'
import { CARD_KINDS, cardCount, type CardKind } from './deck-piles'
import { shortName, type DeckProblems } from './deck-problems'
import { libraryCard, type DeckContent, type LibraryCard } from './deck-value'
import styles from './AddCards.module.css'

/** Rows drawn at first and added each time the list nears its end. */
const ROWS = 60

/** A long list that grows as it is scrolled. */
function Rows({ cards, row }: { cards: CardToAdd[]; row: (card: LibraryCard) => ReactNode }) {
  const [shown, setShown] = useState(ROWS)
  const end = useRef<HTMLLIElement>(null)
  const more = cards.length > shown
  useEffect(() => {
    if (!more || !end.current) {
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && setShown((now) => now + ROWS),
      { rootMargin: '600px' },
    )
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [more, shown])
  return (
    <ul className={styles.rows}>
      {cards.slice(0, shown).map(({ card }) => row(card))}
      {more && <li ref={end} aria-hidden="true" />}
    </ul>
  )
}

function Problem({
  title,
  quiet = false,
  children,
}: {
  title: string
  /** For what a player may leave as it is. */
  quiet?: boolean
  children: ReactNode
}) {
  return (
    <section className={styles.problem} data-quiet={quiet ? '' : undefined}>
      <h3>{title}</h3>
      {children}
    </section>
  )
}

export interface SpellingFix {
  name: string
  /** What the pasted list said. */
  was: string
}

function NotFoundRow({
  card,
  onFind,
  onDrop,
}: {
  card: LibraryCard
  onFind: () => void
  onDrop: () => void
}) {
  const leaveOutId = useId()
  return (
    <div className={`${styles.unknown} rr-block`}>
      <button type="button" className={styles.choice} onClick={onFind}>
        {card.name}
        {card.quantity > 1 && ` ×${card.quantity}`}
        <span>Press to find it</span>
      </button>
      <button
        type="button"
        className={styles.leaveOut}
        aria-labelledby={leaveOutId}
        onClick={onDrop}
      >
        <span hidden id={leaveOutId}>
          Leave out {card.name}
        </span>
        ✕
      </button>
    </div>
  )
}

/** The column beside a deck: what is left to settle, then every card the deck can take. */
export function AddCards({
  deck,
  index,
  problems,
  fixed,
  out,
  missing,
  oneCommander,
  preview,
  onAdd,
  onTakeOut,
  onDrop,
  onLead,
  onOneCommander,
  onChangeCommander,
  onFill,
}: {
  deck: DeckContent
  index: CardIndex | null
  problems: DeckProblems
  fixed: SpellingFix[]
  /** Cards taken out on this visit, the last one first. */
  out: LibraryCard[]
  missing: number
  /** The player wants no second commander. */
  oneCommander: boolean
  preview: CardPreview
  onAdd: (card: LibraryCard, instead?: string) => void
  onTakeOut: (card: LibraryCard) => void
  /** Drops a name no card has everywhere, or a card from the sideboard alone. */
  onDrop: (name: string, sideboardOnly?: boolean) => void
  onLead: (card: LibraryCard) => void
  onOneCommander: () => void
  onChangeCommander: () => void
  onFill: () => void
}) {
  const [query, setQuery] = useState('')
  const [pressed, setPressed] = useState<ReadonlySet<string>>(new Set())
  /** The headings pressed against their usual state. */
  const [turned, setTurned] = useState<ReadonlySet<CardKind>>(new Set())
  /** The name no card has that the next card replaces. */
  const [replacing, setReplacing] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const kind = deckKind(deck)
  const pool = kind === 'limited'
  const { commandZone, cards, sideboard } = deck
  const notFound = new Set(problems.unknown.map((card) => card.name))
  // The name can leave the deck, by its own cross, before a card takes its place.
  const instead = replacing !== null && notFound.has(replacing) ? replacing : undefined
  const resting = sideboard.filter((card) => !notFound.has(card.name))

  const all = useMemo(
    () =>
      pool
        ? sideboard
            .map((card) => cardToAdd(card))
            .sort((a, b) => a.card.name.localeCompare(b.card.name))
        : index
          ? catalogCards(index)
          : [],
    [pool, sideboard, index],
  )
  const { commander, deckColors } = useMemo(() => {
    const commander = commanderColors(commandZone, index)
    // Commanders whose colors cannot be told must not hide cards by their printed cost either.
    const colored = commandZone.length && !commander ? [] : [...commandZone, ...cards]
    return { commander, deckColors: new Set(colored.flatMap((card) => card.colors)) }
  }, [commandZone, cards, index])
  const colorChoices = useMemo(
    () =>
      pool
        ? [...'WUBRG', 'C'].filter((color) =>
            all.some(({ card }) =>
              color === 'C' ? !card.colors.length : card.colors.includes(color),
            ),
          )
        : commanderColorChoices(all, commander),
    [pool, all, commander],
  )
  // A new commander can take away the button of a pressed color.
  const colors = useMemo(() => stillOffered(pressed, colorChoices), [pressed, colorChoices])
  const untouched = !query.trim() && !colors.size
  const found = useMemo(() => {
    const taken = new Set([
      ...out.map((card) => card.name),
      // One copy is all a Commander deck may have.
      ...(kind === 'commander' ? [...commandZone, ...cards].map((card) => card.name) : []),
      ...(kind === 'constructed' ? sideboard.map((card) => card.name) : []),
      ...LAND_COLORS,
    ])
    return matchingCards(all, {
      query,
      colors,
      commander,
      deck: pool ? new Set() : deckColors,
    }).filter(({ card }) => !taken.has(card.name))
  }, [all, query, colors, commander, deckColors, pool, kind, out, commandZone, cards, sideboard])

  useEffect(() => {
    if (query.trim().length < 2) {
      return
    }
    const wait = setTimeout(
      () =>
        trackDeckSearch({
          queryLength: query.trim().length,
          outcome: 'success',
          resultCount: found.length,
        }),
      1000,
    )
    return () => clearTimeout(wait)
  }, [query, found.length])

  const matches = (list: LibraryCard[]) =>
    matchingCards(
      list.map((card) => cardToAdd(card)),
      { query, colors, commander: null, deck: new Set() },
    ).map(({ card }) => card)

  function add(card: LibraryCard) {
    onAdd({ ...card, quantity: 1 }, instead)
    setReplacing(null)
    if (instead) {
      setQuery('')
    }
  }
  function find(card: LibraryCard) {
    setReplacing(card.name)
    setQuery(card.name.split(/[\s,]/)[0]!)
    setPressed(new Set())
    search.current?.focus()
    requestAnimationFrame(() => search.current?.select())
  }
  function toggleColor(color: string) {
    const next = new Set(colors)
    if (!next.delete(color)) {
      next.add(color)
    }
    setPressed(next)
  }
  function turn(heading: CardKind) {
    const next = new Set(!pool && untouched && !turned.has(heading) ? [] : turned)
    if (!next.delete(heading)) {
      next.add(heading)
    }
    setTurned(next)
  }

  const row = (press: (card: LibraryCard) => void, label: string) => (card: LibraryCard) => (
    <CardRow
      key={card.name}
      card={card}
      label={`${label} ${card.name}`}
      preview={preview}
      onPress={() => press(card)}
    />
  )
  const adding = row(add, 'Add')
  const lands = landChoices(commander, deckColors).map((land) => libraryCard(basicLand(land), 1))
  const leaders = new Set(commandZone.map((card) => card.name))
  const flagged = [...commandZone, ...cards.filter((card) => !leaders.has(card.name))].filter(
    (card) => problems.cards.has(card.name),
  )
  const listed = problems.wrongColors
    ? flagged.filter((card) => !problems.cards.get(card.name)!.startsWith('Not in '))
    : flagged

  return (
    <aside className={styles.column} aria-label="Add cards">
      <TextField
        ref={search}
        className={styles.search}
        placeholder="Card name"
        aria-label="Card name"
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value)
          setTurned(new Set())
        }}
      />
      <ColorFilter choices={colorChoices} selected={colors} onToggle={toggleColor} />
      <div className={styles.list}>
        {untouched && (
          <>
            {problems.commanders && (
              <Problem title="Choose a commander">
                {problems.commanders.length ? (
                  <ul className={styles.rows}>{problems.commanders.map(row(onLead, 'Choose'))}</ul>
                ) : (
                  <p>Search for a legendary creature and press it.</p>
                )}
              </Problem>
            )}
            {problems.partners.length > 0 && !oneCommander && (
              <Problem title="Second commander?" quiet>
                <ul className={styles.rows}>{problems.partners.map(row(onLead, 'Choose'))}</ul>
                <button type="button" className={styles.choice} onClick={onOneCommander}>
                  No, just one
                </button>
              </Problem>
            )}
            {problems.unknown.length > 0 && (
              <Problem title="Not found">
                {problems.unknown.map((card) => (
                  <NotFoundRow
                    key={card.name}
                    card={card}
                    onFind={() => find(card)}
                    onDrop={() => onDrop(card.name)}
                  />
                ))}
              </Problem>
            )}
            {problems.wrongColors > 0 && (
              <Problem title="Wrong color">
                <p>
                  {problems.wrongColors} cards are outside{' '}
                  {commandZone.map((card) => shortName(card.name)).join(' and ')}’s colors.
                </p>
                <button type="button" className={styles.choice} onClick={onChangeCommander}>
                  Change commander
                </button>
              </Problem>
            )}
            {(listed.length > 0 || problems.other.length > 0) && (
              <Problem title="Not allowed">
                {problems.other.map((error) => (
                  <p key={error}>{error}</p>
                ))}
                {listed.map((card) => (
                  <ul key={card.name} className={styles.rows}>
                    {row(onTakeOut, 'Take out')(card)}
                    <li className={styles.reason}>{problems.cards.get(card.name)}</li>
                  </ul>
                ))}
              </Problem>
            )}
            {fixed.length > 0 && (
              <Problem title="Spelling fixed" quiet>
                {fixed.flatMap(({ name, was }) => {
                  const card = [...commandZone, ...cards, ...sideboard].find(
                    (other) => other.name === name,
                  )
                  return card
                    ? [
                        <ul key={was} className={styles.rows}>
                          {row(onTakeOut, 'Take out')(card)}
                          <li className={`${styles.reason} rr-block`}>You had “{was}”</li>
                        </ul>,
                      ]
                    : []
                })}
              </Problem>
            )}
          </>
        )}
        {missing > 1 && untouched && (
          <button type="button" className={styles.choice} onClick={onFill}>
            Fill with lands
            <span>Adds {missing} basic lands</span>
          </button>
        )}
        <ul className={styles.rows}>
          {matches(lands).map(adding)}
          {matches(out).map(adding)}
        </ul>
        {kind === 'constructed' && resting.length > 0 && (
          <section>
            <h3 className={styles.heading}>
              Sideboard <span>{cardCount(resting)}</span>
            </h3>
            <ul className={styles.rows}>
              {matches(resting).map((card) => (
                <CardRow
                  key={card.name}
                  card={card}
                  label={`Add ${card.name}`}
                  problem={problems.cards.get(card.name)}
                  preview={preview}
                  onPress={() => add(card)}
                  onDrop={() => onDrop(card.name, true)}
                />
              ))}
            </ul>
          </section>
        )}
        {CARD_KINDS.map((heading) => {
          const own = found.filter((card) => card.kind === heading)
          const open = (pool || !untouched) !== turned.has(heading)
          return (
            own.length > 0 && (
              <section key={heading}>
                <h3 className={styles.heading}>
                  <button type="button" aria-expanded={open} onClick={() => turn(heading)}>
                    {heading}
                    <span>
                      {own.reduce((sum, { card }) => sum + card.quantity, 0).toLocaleString('en')}{' '}
                      {open ? '−' : '+'}
                    </span>
                  </button>
                </h3>
                {open && <Rows key={`${query}${[...colors].join('')}`} cards={own} row={adding} />}
              </section>
            )
          )
        })}
        {!found.length &&
          !matches(lands).length &&
          !matches(out).length &&
          !matches(resting).length &&
          !untouched && (
            <p role="status" className={styles.none}>
              {!all.length
                ? 'The cards did not load.'
                : commander && !colors.size
                  ? 'No cards match in your commander’s colors.'
                  : 'No cards match.'}
            </p>
          )}
      </div>
    </aside>
  )
}
