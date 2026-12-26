import { createPortal } from 'react-dom'
import { CardHoverPreview } from '@shared/cards/CardHoverPreview'
import { indexDraftCard } from '@shared/cards/catalog'
import { trackSetupAction } from '@shared/observability/analytics'
import { useCardIndex } from './use-card-index'
import { Popover } from '@base-ui/react/popover'
import { useEffect, useRef, useState } from 'react'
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

/** Keep Forge's explanation and order the reasons by the minimum it reports. */
function findings(bracket: CommanderBracket) {
  return bracket.explanation
    .split('\n\n')
    .flatMap((section) => {
      const [heading, ...rows] = section.split('\n').map((line) => line.trim())
      if (!heading || heading.startsWith('Minimum Commander Bracket:') || rows[0] === 'None') {
        return []
      }
      const reasons = rows.filter((row) =>
        /at least Bracket \d|do not raise|does not raise/i.test(row),
      )
      const cards = rows.filter((row) => !reasons.includes(row))
      const level = Math.max(
        0,
        ...reasons.map((row) => Number(/at least Bracket (\d)/i.exec(row)?.[1] ?? 0)),
      )
      return [{ heading, cards, reasons, level }]
    })
    .sort((a, b) => b.level - a.level)
}

function BracketHelp({ bracket }: { bracket: CommanderBracket }) {
  const groups = findings(bracket)
  const trigger = useRef<HTMLButtonElement>(null)
  const [room, setRoom] = useState(470)
  const { index } = useCardIndex()
  const [preview, setPreview] = useState<{ name: string; beside: DOMRect } | null>(null)
  const card = preview && index?.card(preview.name)
  function line(text: string) {
    const parts = index?.card(text) ? [text] : text.split(/( \+ |: )/)
    return parts.map((name, i) => {
      if (!index?.card(name)) {
        return name
      }
      function inspect(element: HTMLElement) {
        const bounds = element.closest('details')!.getBoundingClientRect()
        const row = element.getBoundingClientRect()
        setPreview({ name, beside: new DOMRect(bounds.x, row.y, bounds.width, row.height) })
      }
      return (
        <button
          key={i}
          className={styles.card}
          type="button"
          onMouseEnter={(e) => inspect(e.currentTarget)}
          onMouseLeave={() => setPreview(null)}
          onFocus={(e) => inspect(e.currentTarget)}
          onBlur={() => setPreview(null)}
          onClick={(e) => inspect(e.currentTarget)}
        >
          {name}
        </button>
      )
    })
  }
  return (
    <Popover.Root
      onOpenChange={(open) => {
        if (!open) {
          setPreview(null)
        } else {
          // Keep the title beside the trigger as sections expand. Low seats need a little headroom.
          const top = trigger.current?.getBoundingClientRect().top ?? 0
          setRoom(Math.floor(window.innerHeight - top - 12))
          if (location.pathname === '/play/game') {
            trackSetupAction('bracket-details')
          }
        }
      }}
    >
      <Popover.Trigger
        aria-label={`Minimum bracket ${bracket.minimum}`}
        ref={trigger}
        openOnHover
        delay={250}
        className={styles.minimum}
      >
        <span className={styles.full}>Minimum bracket {bracket.minimum}</span>
        <span className={styles.short}>Bracket {bracket.minimum}+</span>
        <span aria-hidden="true">?</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className={styles.positioner}
          side="left"
          align="start"
          alignOffset={Math.min(0, room - 240)}
          sideOffset={8}
          collisionPadding={10}
        >
          <Popover.Popup
            className={`public-theme ${styles.bracketHelp}`}
            style={{
              maxHeight: `min(${Math.max(240, Math.min(room, 470))}px, var(--available-height))`,
            }}
            onScroll={() => setPreview(null)}
          >
            <Popover.Title>Minimum bracket {bracket.minimum}</Popover.Title>
            <p>
              {groups.length
                ? 'The deck may play above this minimum.'
                : 'Forge found no cards or combos that raise the minimum.'}
            </p>
            {groups.map(({ heading, cards, reasons, level }) => (
              <details key={heading} name="bracket-reasons" onToggle={() => setPreview(null)}>
                <summary>
                  <strong>{heading}</strong> <span>{cards.length}</span>
                  {level > 0 && level < bracket.minimum && <small>Min. {level}</small>}
                  {reasons.some((line) => line.includes('do not raise')) && (
                    <small>No increase</small>
                  )}
                </summary>
                {reasons.map((reason) => (
                  <p key={reason}>{reason}</p>
                ))}
                <ul>
                  {cards.map((text, i) => (
                    <li key={i}>{line(text)}</li>
                  ))}
                </ul>
              </details>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
      {preview &&
        card &&
        createPortal(
          <CardHoverPreview card={indexDraftCard(card)} beside={preview.beside} width={270} />,
          document.body,
        )}
    </Popover.Root>
  )
}
