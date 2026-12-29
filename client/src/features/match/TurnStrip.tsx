import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import type { turnPreview } from './timeline-turns'
type Moment = ReturnType<typeof turnPreview>
import { artCropUrl } from '@shared/cards/scryfall'
import { useBoardView } from './board/BoardSettings'
import { TimelineHelp } from './TimelineHelp'
import styles from './TurnStrip.module.css'

export function TurnStrip({
  onHelp,
  last,
  selected,
  live,
  choose,
  preview,
  returnLive,
  scroll,
}: {
  onHelp?: () => void
  last: number
  selected: number
  live?: boolean
  choose: (turn: number) => void
  preview: (turn: number) => Promise<Moment | undefined>
  scroll?: RefObject<{ last: number; top: number } | null>
  returnLive?: () => void
}) {
  const { hideCardArt } = useBoardView()
  const list = useRef<HTMLDivElement>(null)
  const [hint, setHint] = useState<{ turn: number; y: number; move?: Moment }>()
  useLayoutEffect(() => {
    const node = list.current
    if (node) {
      node.scrollTop = scroll?.current?.last === last ? scroll.current.top : node.scrollHeight
    }
  }, [last, scroll])
  function show(node: HTMLElement, turn: number) {
    const y = node.getBoundingClientRect().top + 15
    setHint({ turn, y })
    void preview(turn)
      .catch(() => undefined)
      .then((move) => setHint((old) => (old?.turn === turn ? { turn, y, move } : old)))
  }
  const move = hint?.move
  const returning = !!returnLive && hint?.turn === last
  return (
    <nav className={styles.strip} aria-label="Game timeline">
      <TimelineHelp onHelp={onHelp} />
      <div
        className={styles.turns}
        ref={list}
        onScroll={(e) => {
          if (scroll) {
            scroll.current = { last, top: e.currentTarget.scrollTop }
          }
          setHint(undefined)
        }}
      >
        {Array.from({ length: last }, (_, i) => i + 1).map((turn) => {
          const end = turn === last && live
          const label = end && returnLive ? 'Return to live turn ' + turn : 'Review turn ' + turn
          return (
            <button
              key={turn}
              type="button"
              aria-label={label}
              aria-current={turn === selected ? 'step' : undefined}
              data-live={end || undefined}
              onPointerEnter={(e) => {
                if (e.buttons === 1 && !end && (returnLive || !live)) {
                  choose(turn)
                } else {
                  show(e.currentTarget, turn)
                }
              }}
              onPointerLeave={() => setHint(undefined)}
              onFocus={(e) => show(e.currentTarget, turn)}
              onBlur={() => setHint(undefined)}
              onClick={() => {
                setHint(undefined)
                if (end && returnLive) {
                  returnLive()
                } else {
                  choose(turn)
                }
              }}
            >
              {turn}
            </button>
          )
        })}
      </div>
      {hint && (
        <div className={styles.tip} style={{ top: Math.max(128, hint.y) }} role="tooltip">
          {!returning && move?.image && !hideCardArt && <img alt="" src={artCropUrl(move.image)} />}
          <div>
            <strong>
              Turn {hint.turn}
              {move ? ' · ' + (move.owner === 'You' ? 'Your turn' : move.owner) : ''}
            </strong>
            {returning ? (
              'Back to game'
            ) : move?.total ? (
              <>
                {move.summary.map((text, i) => (
                  <span key={i}>{text}</span>
                ))}
                {move.total > 3 && <small>{move.total} events</small>}
              </>
            ) : (
              (move?.action ?? 'View board')
            )}
          </div>
        </div>
      )}
    </nav>
  )
}
