import { Popover } from '@base-ui/react/popover'
import { useEffect, useState, type ReactNode } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { DeckDetail } from '@shared/api/contracts'
import { commanderBracket, type CommanderBracket } from '@shared/cards/parse-decklist'
import { canWarmEngine } from './warm-engine'
import styles from './GameSetup.module.css'

export function DeckInspection({
  deck,
  opponent,
  compare = false,
  children,
}: {
  deck: DeckDetail
  opponent?: string
  compare?: boolean
  children?: ReactNode
}) {
  const text = deckDetailToGreDeck(deck)
  const [inspected, setInspected] = useState(false)
  const [report, setReport] = useState<{ text: string; bracket: CommanderBracket | null }>()
  const commander = deck.hasCommander
  // Visiting Play alone must not start a worker. Compare the chosen matchup on
  // desktop, or wait until the player opens the list on a metered connection.
  const comparing = compare || Boolean(opponent)
  useEffect(() => {
    if (
      !commander ||
      !text ||
      (!inspected && !(comparing && canWarmEngine())) ||
      report?.text === text
    ) {
      return
    }
    let active = true
    void commanderBracket(text).then((bracket) => {
      if (active) {
        setReport({ text, bracket })
      }
    })
    return () => {
      active = false
    }
  }, [text, commander, inspected, comparing, report])
  const bracket = report?.text === text ? report?.bracket : undefined
  return (
    <div
      className={styles.deckList}
      role="group"
      aria-label={opponent ? opponent + ' deck list' : 'Your deck list'}
    >
      <details
        onToggle={(event) => {
          if (event.currentTarget.open) {
            setInspected(true)
            // The engine may have failed to start; opening the list again asks once more.
            setReport((current) => (current?.bracket === null ? undefined : current))
          }
        }}
      >
        <summary>{opponent === 'Opponent' ? 'View opponent deck list' : 'View deck list'}</summary>
        {children}
        {commander && opponent && <strong>{deck.name}</strong>}
        {commander && !bracket && (
          <p>{bracket === null ? 'Bracket unavailable' : 'Checking bracket…'}</p>
        )}
        <pre>{text}</pre>
      </details>
      {commander && bracket && <BracketHelp bracket={bracket} />}
    </div>
  )
}

function BracketHelp({ bracket }: { bracket: CommanderBracket }) {
  // Omit empty sections of Forge's English report so the relevant cards fit in the popover.
  const findings = bracket.explanation
    .split('\n\n')
    .filter(
      (section) =>
        !section.endsWith('\n  None') &&
        section !== `Minimum Commander Bracket: ${bracket.minimum}`,
    )
    .join('\n\n')
  return (
    <Popover.Root>
      <Popover.Trigger openOnHover delay={200} className={styles.minimum}>
        Minimum bracket {bracket.minimum}
        <span aria-hidden="true">?</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className={styles.positioner}
          align="end"
          sideOffset={6}
          collisionPadding={10}
        >
          <Popover.Popup className={`public-theme ${styles.bracketHelp}`}>
            <Popover.Title>Commander brackets</Popover.Title>
            <p>
              Brackets help you match decks of similar power. Higher brackets allow stronger cards
              and faster combos.
            </p>
            <p>
              Forge checks for cards and combos that set a minimum bracket. A deck can still play
              above that level.
            </p>
            <div className={styles.explanation}>
              {findings || 'Forge found no cards or combos that raise the minimum bracket.'}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
