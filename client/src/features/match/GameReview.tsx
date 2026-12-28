import { TimelineHelp } from './TimelineHelp'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  attachTranscript,
  TranscriptFrameSource,
  type TranscriptBundle,
} from '@engine/replay/gre-transcript'
import { artCropUrl } from '@shared/cards/scryfall'
import { boardCommands } from './board-commands'
import { useBoardView } from './board/BoardSettings'
import { GreStore } from '@engine/runtime/gre-store'
import { openPractice, reviewMoments, type Moment } from '@engine/runtime/practice'
import { NO_DWELL } from '@engine/state/presentation-policy'
import type { GreStartConfig } from '@engine/runtime/start'
import { createExternalStore } from '@shared/react/create-external-store'
import { Board } from './tabletop/Board'
import { timelineTurns } from './timeline-turns'
import styles from './GameReview.module.css'

type Practice = Awaited<ReturnType<typeof openPractice>>

function beforeMove(m: Moment) {
  if (!m.answer || m.action === 'Made a choice') {
    return m.answer ? 'Before your choice' : m.action
  }
  return 'Before you ' + m.action.charAt(0).toLowerCase() + m.action.slice(1)
}

/** A turn has one stop on the rail, even if it contains a long stack of choices. */
function Timeline({
  moments,
  index,
  choose,
  play,
  status,
  error,
  cancel,
}: {
  moments: Moment[]
  index: number
  choose: (index: number) => void
  play: () => void
  status: string
  error: string
  cancel: () => void
}) {
  const { hideCardArt } = useBoardView()
  const current = moments[index]!
  const turns = timelineTurns(moments)
  const position = turns.findIndex((t) => moments[t.start]!.turn === current.turn)
  const start = turns[position]!.start
  const count = (turns[position + 1]?.start ?? moments.length) - start
  const [hover, setHover] = useState<number>()
  const hovered = hover != null ? moments[turns[hover]!.focus] : undefined
  const title = current.turn ? 'Turn ' + current.turn : 'Opening hand'
  const last = turns.length - 1
  const step = (by: number) => choose(Math.max(0, Math.min(moments.length - 1, index + by)))
  const wheel = useRef(0)
  function locate(element: HTMLElement, y: number) {
    const box = element.getBoundingClientRect()
    return Math.min(last, Math.max(0, Math.round(((y - box.top) / box.height) * last)))
  }
  const stride = Math.max(1, Math.ceil(turns.length / 14))
  const info = status || error || current.reason
  return (
    <nav
      aria-label="Game timeline"
      className={styles.timeline}
      onWheel={(event) => {
        if (event.ctrlKey || Math.abs(event.deltaY) < 2) {
          return
        }
        const time = performance.now()
        if (time - wheel.current > 135) {
          wheel.current = time
          step(Math.sign(event.deltaY))
        }
      }}
    >
      {last > 0 && (
        <div
          className={styles.rail}
          role="slider"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Jump to turn"
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={position}
          aria-valuetext={title}
          onKeyDown={(event) => {
            const target: Record<string, number> = {
              ArrowUp: position - 1,
              ArrowDown: position + 1,
              Home: 0,
              End: last,
            }
            const next = target[event.key]
            if (next !== undefined) {
              event.preventDefault()
              choose(turns[Math.max(0, Math.min(last, next))]!.focus)
            }
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) {
              return
            }
            event.currentTarget.setPointerCapture(event.pointerId)
            setHover(undefined)
            choose(turns[locate(event.currentTarget, event.clientY)]!.focus)
          }}
          onPointerMove={(event) => {
            const next = locate(event.currentTarget, event.clientY)
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              if (next !== position) {
                choose(turns[next]!.focus)
              }
            } else {
              setHover(next)
            }
          }}
          onPointerLeave={() => setHover(undefined)}
          onBlur={() => setHover(undefined)}
        >
          <span className={styles.track}>
            <i style={{ height: (position / last) * 100 + '%' }} />
          </span>
          {turns.map(({ focus }, t) => {
            const stop = moments[focus]!
            const portrait =
              stop.cast &&
              stop.image &&
              !hideCardArt &&
              stride <= 2 &&
              (t === 0 || !moments[turns[t - 1]!.focus]?.cast)
            const show =
              t === position ||
              t === hover ||
              portrait ||
              (t % stride === 0 && (stride === 1 || Math.abs(t - position) >= stride))
            return (
              <span
                key={stop.turn}
                style={{ top: (100 * t) / last + '%' }}
                className={styles.tick}
                data-active={position === t || undefined}
                data-hover={hover === t || undefined}
                data-playable={!!stop.answer}
                data-past={t < position}
              >
                {portrait && <img alt="" src={artCropUrl(stop.image!)} />}
                {show && <span>{stop.turn || '◆'}</span>}
              </span>
            )
          })}
          {hovered && hover !== position && (
            <span className={styles.tip} style={{ top: (100 * hover!) / last + '%' }}>
              <strong>
                {hovered.turn ? 'Turn ' + hovered.turn + ' · ' + hovered.owner : 'Opening hand'}
              </strong>
              {hovered.action}
            </span>
          )}
        </div>
      )}
      <div className={styles.focus}>
        <div className={styles.controls}>
          <button
            type="button"
            aria-label="Previous choice"
            title="Previous choice (←)"
            disabled={!index}
            onClick={() => step(-1)}
          >
            ‹
          </button>
          <span>{count > 1 ? 'Move ' + (index - start + 1) + ' of ' + count : 'Timeline'}</span>
          <button
            type="button"
            aria-label="Next choice"
            title="Next choice (→)"
            disabled={index === moments.length - 1}
            onClick={() => step(1)}
          >
            ›
          </button>
        </div>
        <div className={styles.move} aria-live="polite">
          {current.image && !hideCardArt && <img alt="" src={artCropUrl(current.image)} />}
          <small>{current.turn ? title + ' · ' + current.owner : 'Before the game'}</small>
          <strong>{beforeMove(current)}</strong>
        </div>
        {count > 1 && (
          <div className={styles.dots} aria-label="Moves this turn">
            {moments.slice(start, start + count).map((m, i) => (
              <button
                type="button"
                key={i}
                aria-current={index === start + i ? 'step' : undefined}
                aria-label={'Move ' + (i + 1) + ': ' + m.action}
                title={m.action}
                onClick={() => choose(start + i)}
              />
            ))}
          </div>
        )}
        {info && (
          <span role="status" className={styles.detail}>
            {info}
          </span>
        )}
        {status ? (
          <button className={styles.cancel} type="button" onClick={cancel}>
            Cancel
          </button>
        ) : (
          !current.reason && (
            <button type="button" className={styles.primary} onClick={play}>
              Play from here
            </button>
          )
        )}
      </div>
    </nav>
  )
}

function ReviewBoard({
  store,
  practice,
  back,
  retry,
}: {
  store: GreStore
  practice?: Practice
  back: () => void
  retry?: () => void
}) {
  const [external] = useState(() => createExternalStore(store))
  useEffect(() => () => external.destroy(), [external])
  const board = useSyncExternalStore(external.subscribe, external.getSnapshot)
  const priority = practice?.priority
  const settings = priority?.uiSnapshot()
  const actions = (
    <div className={styles.retries}>
      <button type="button" onClick={back}>
        Back to review
      </button>
      <button type="button" className={styles.primary} onClick={retry}>
        Try again
      </button>
    </div>
  )
  if (practice && !board.gameOver && board.connectionClose) {
    return (
      <div role="alert" className={styles.stopped}>
        Practice stopped. Your original game is unchanged.{actions}
      </div>
    )
  }
  return (
    <Board
      board={board}
      interactive={!!practice}
      replay={!practice}
      commands={
        priority && board.connected && !board.gameOver && !board.presentation?.lagging
          ? boardCommands(store, priority, board.prompt)
          : undefined
      }
      stops={settings?.stops}
      fullControl={settings?.fullControl}
      onToggleStop={priority ? (key) => void priority.toggleStop(key) : undefined}
      onFullControl={priority ? (enabled) => void priority.setFullControl(enabled) : undefined}
      onStopPassing={settings?.passing ? () => void priority?.cancelYield() : undefined}
      outcomeExtra={actions}
    />
  )
}

export default function GameReview({
  journal,
  config,
  close,
  finished,
  initialTurn,
}: {
  journal: TranscriptBundle
  config: GreStartConfig
  close: () => void
  finished: boolean
  initialTurn?: number
}) {
  const [store] = useState(() => GreStore.practice())
  const [source] = useState(() => new TranscriptFrameSource(journal))
  const [moments, setMoments] = useState<Moment[]>([])
  const [index, setIndex] = useState(0)
  const [practice, setPractice] = useState<Practice>()
  const [status, setStatus] = useState('Loading game…')
  const [error, setError] = useState('')
  const branch = useRef<AbortController | null>(null)
  const current = moments[index]
  useEffect(() => {
    let active = true
    void Promise.all([source.ready(), reviewMoments(journal)])
      .then(([, stops]) => {
        if (!active) {
          return
        }
        store.setDwellPolicy(NO_DWELL)
        attachTranscript(store, source)
        const last = stops[stops.map((stop) => !!stop.answer).lastIndexOf(true)]
        const landing = timelineTurns(stops).find(
          (t) => stops[t.start]!.turn === (initialTurn ?? last?.turn),
        )
        setIndex(landing?.focus ?? 0)
        setMoments(stops)
        setStatus(stops.length ? '' : 'No choices recorded yet.')
      })
      .catch(() => setStatus('This game could not be loaded.'))
    return () => {
      active = false
      branch.current?.abort()
      source.stop()
      store.clearSession()
    }
  }, [journal, store, source, initialTurn])
  useLayoutEffect(() => {
    if (current && !practice) {
      source.seek(current.frame)
    }
  }, [current, practice, source])
  function back() {
    branch.current?.abort()
    branch.current = null
    setPractice(undefined)
    setStatus('')
    setError('')
  }
  function choose(next: number) {
    back()
    setIndex(next)
  }
  useEffect(() => {
    if (practice) {
      return
    }
    function navigate(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLInputElement ||
        document.querySelector('dialog[open], :popover-open')
      ) {
        return
      }
      if (event.key === 'Escape') {
        close()
      }
      if (event.key === 'ArrowLeft' && index > 0) {
        choose(index - 1)
      }
      if (event.key === 'ArrowRight' && index + 1 < moments.length) {
        choose(index + 1)
      }
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  })
  async function play() {
    if (!current?.answer || current.reason) {
      return
    }
    back()
    const controller = new AbortController()
    branch.current = controller
    setStatus('Opening practice…')
    const timer = setTimeout(() => {
      if (branch.current === controller) {
        back()
        setError('Opening took too long. Try again.')
      }
    }, 60000)
    try {
      const game = await openPractice(
        config,
        journal,
        current.answer,
        controller.signal,
        (done, total) => {
          if (branch.current === controller && !controller.signal.aborted) {
            setStatus('Replaying moves · ' + done + ' / ' + total)
          }
        },
      )
      if (!controller.signal.aborted) {
        setPractice(game)
        setStatus('')
      }
    } catch {
      if (!controller.signal.aborted) {
        back()
        setError('We couldn’t verify this position. Try another choice.')
      }
    } finally {
      clearTimeout(timer)
    }
  }
  return (
    <section
      className={styles.room}
      aria-label="Game review"
      data-reviewing={!practice || undefined}
    >
      <header className={styles.header}>
        <button type="button" onClick={practice ? back : close}>
          ← {practice ? 'Back to review' : finished ? 'Result' : 'Back to game'}
        </button>
        {practice ? (
          <>
            <span>Practice · {current?.turn ? 'Turn ' + current.turn : 'Opening hand'}</span>
            <button type="button" onClick={() => void play()}>
              Try again
            </button>
          </>
        ) : (
          <>
            <span>Game review</span>
            <TimelineHelp />
          </>
        )}
      </header>
      {practice ? (
        <ReviewBoard
          key="practice"
          store={practice.store}
          practice={practice}
          back={back}
          retry={() => void play()}
        />
      ) : current ? (
        <>
          <ReviewBoard key="review" store={store} back={back} />
          <Timeline
            moments={moments}
            index={index}
            choose={choose}
            play={() => void play()}
            status={status}
            error={error}
            cancel={back}
          />
        </>
      ) : (
        <div role="status" className={styles.stopped}>
          {status}
        </div>
      )}
    </section>
  )
}
