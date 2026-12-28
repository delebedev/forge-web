import { TurnStrip } from './TurnStrip'
import type { ReactNode, RefObject } from 'react'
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
  const title = current.turn ? 'Turn ' + current.turn : 'Opening hand'
  const step = (by: number) => choose(Math.max(0, Math.min(moments.length - 1, index + by)))
  const info = status || error || current.reason
  return (
    <div className={styles.timeline}>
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
          <span>{count > 1 ? 'Move ' + (index - start + 1) + ' of ' + count : 'Move 1 of 1'}</span>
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
    </div>
  )
}

function ReviewBoard({
  store,
  practice,
  back,
  retry,
  corner,
  timeline,
  onReportBug,
}: {
  corner: ReactNode
  timeline?: ReactNode
  onReportBug: () => void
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
      corner={corner}
      timeline={timeline}
      onReportBug={onReportBug}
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
  timelineScroll,
  onReportBug,
}: {
  onReportBug: () => void
  journal: TranscriptBundle
  config: GreStartConfig
  close: () => void
  finished: boolean
  initialTurn?: number
  timelineScroll?: RefObject<{ last: number; top: number } | null>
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
  const turns = timelineTurns(moments)
  const target = (turn: number) => turns.find((t) => moments[t.start]?.turn === turn)
  const corner = (
    <div className={styles.header}>
      {practice && (
        <>
          <button className={styles.origin} type="button" onClick={back}>
            <strong>Practice · {current?.turn ? 'Turn ' + current.turn : 'Opening hand'}</strong>{' '}
            Back to review
          </button>
          <button type="button" onClick={() => void play()}>
            Retry
          </button>
        </>
      )}
      <button type="button" onClick={close}>
        {finished ? 'Back to result' : 'Back to game'}
      </button>
    </div>
  )
  return (
    <section
      className={styles.room}
      aria-label="Game review"
      data-reviewing={!practice || undefined}
    >
      {practice ? (
        <ReviewBoard
          key="practice"
          corner={corner}
          onReportBug={onReportBug}
          store={practice.store}
          practice={practice}
          back={back}
          retry={() => void play()}
        />
      ) : current ? (
        <>
          <ReviewBoard
            key="review"
            store={store}
            back={back}
            corner={corner}
            onReportBug={onReportBug}
            timeline={
              <TurnStrip
                last={moments.at(-1)!.turn}
                scroll={timelineScroll}
                selected={current.turn}
                live={!finished}
                returnLive={finished ? undefined : close}
                choose={(turn) => {
                  const t = target(turn)
                  if (t) {
                    choose(t.focus)
                  }
                }}
                preview={async (turn) => {
                  const t = target(turn)
                  return t ? moments[t.focus] : undefined
                }}
              />
            }
          />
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
          {corner}
        </div>
      )}
    </section>
  )
}
