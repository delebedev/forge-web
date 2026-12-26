import { Popover } from '@base-ui/react/popover'
import { useEffect, useState } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { DeckDetail } from '@shared/api/contracts'
import { commanderBracket, type CommanderBracket } from '@shared/cards/parse-decklist'
import styles from './DeckBracket.module.css'

type Check = { bracket?: CommanderBracket | null; done: Promise<void> }

const checks = new Map<string, Check>()

/** One check for each list, however many places show it. A failed one runs again when next asked. */
function checkBracket(text: string): Check {
  let check = checks.get(text)
  if (!check || check.bracket === null) {
    const started: Check = {
      done: commanderBracket(text).then((bracket) => {
        started.bracket = bracket
      }),
    }
    checks.set(text, (check = started))
  }
  return check
}

/** A Commander deck's minimum bracket. Asking for it starts the engine. */
export function DeckBracket({
  deck,
  quiet,
}: {
  deck: DeckDetail
  /** Shows nothing until the bracket is known. */
  quiet?: boolean
}) {
  const text = deck.hasCommander ? deckDetailToGreDeck(deck) : null
  return text ? <ListBracket text={text} quiet={quiet} /> : null
}

export function ListBracket({ text, quiet = false }: { text: string; quiet?: boolean }) {
  const [, setChecked] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    if (text) {
      void checkBracket(text).done.then(() => active && setChecked(text))
    }
    return () => {
      active = false
    }
  }, [text])
  if (!text) {
    return null
  }
  const bracket = checks.get(text)?.bracket
  if (bracket) {
    return <BracketHelp bracket={bracket} />
  }
  return quiet ? null : (
    <span>{bracket === null ? 'Bracket unavailable' : 'Checking bracket…'}</span>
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
