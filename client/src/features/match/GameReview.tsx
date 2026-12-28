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
import { timelineTurns, practiceStart, highlight, turnPreview } from './timeline-turns'
import styles from './GameReview.module.css'

type Practice = Awaited<ReturnType<typeof openPractice>>

function Timeline({
  moments,
  index,
  choose,
  play,
  origin,
  status,
  error,
  cancel,
  watching,
  watch,
  exit,
}: {
  exit: ReactNode
  moments: Moment[]
  index: number
  choose: (index: number) => void
  origin?: Moment
  play: () => void
  status: string
  error: string
  cancel: () => void
  watching: boolean
  watch: (i?: number) => void
}) {
  const { hideCardArt } = useBoardView()
  const current = moments[index]!
  const turns = timelineTurns(moments)
  const position = turns.findIndex((t) => moments[t.start]!.turn === current.turn)
  const start = turns[position]!.start
  const count = (turns[position + 1]?.start ?? moments.length) - start
  const title = current.turn ? 'Turn ' + current.turn : 'Opening hand'
  const [all, setAll] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const rows = moments.slice(start, start + count).map((m, i) => ({ m, i: start + i }))
  const shown = rows.filter(({ i }) => all || i === index || highlight(moments, i))
  const info = status || error || (!origin && 'No playable choice has been recorded yet.')
  useLayoutEffect(() => {
    const box = list.current
    const row = box?.querySelector<HTMLElement>('[aria-current="step"]')
    if (box && row) {
      const center = () => {
        box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2
      }
      center()
      const observer = new ResizeObserver(center)
      observer.observe(box)
      return () => observer.disconnect()
    }
    return undefined
  }, [index, all])
  return (
    <div className={styles.timeline}>
      <div className={styles.focus}>
        <div className={styles.controls}>
          <button
            type="button"
            aria-label="Previous turn"
            disabled={!position}
            onClick={() => choose(turns[position - 1]!.focus)}
          >
            ‹
          </button>
          <span>
            {title}
            {current.turn ? ' · ' + current.owner : ''}
          </span>
          <button
            type="button"
            aria-label="Next turn"
            disabled={position === turns.length - 1}
            onClick={() => choose(turns[position + 1]!.focus)}
          >
            ›
          </button>
          <button
            type="button"
            disabled={!!status}
            aria-label={watching ? 'Pause' : 'Watch turn'}
            title={watching ? 'Pause' : 'Watch turn'}
            onClick={() => watch(watching ? undefined : start)}
          >
            <span aria-hidden="true">{watching ? 'Ⅱ' : '▶'}</span>{' '}
            {watching ? 'Pause' : 'Watch turn'}
          </button>
        </div>
        <div className={styles.events} ref={list} aria-label="Turn history" role="group">
          {shown.map(({ m, i }) => (
            <button
              type="button"
              key={i}
              aria-current={i === index ? 'step' : undefined}
              data-choice={!!m.answer}
              data-related={moments[i - 1]?.frame === m.frame || undefined}
              onClick={() => choose(i)}
            >
              {m.image && !hideCardArt ? (
                <img src={artCropUrl(m.image)} alt="" />
              ) : (
                <span aria-hidden="true">{m.answer ? '◇' : '•'}</span>
              )}
              <span>
                {i === index && m.answer && <small>Your choice</small>}
                {m.action}
              </span>
            </button>
          ))}
        </div>
        {rows.some(({ i }) => !highlight(moments, i)) && (
          <button
            className={styles.steps}
            type="button"
            aria-pressed={all}
            onClick={() => setAll(!all)}
          >
            {all ? 'Highlights' : 'All steps · ' + count}
          </button>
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
          <button type="button" className={styles.primary} onClick={play} disabled={!origin}>
            {!origin || origin === current ? (
              'Play from here'
            ) : (
              <>
                Play from last choice
                <small>
                  {origin.turn ? 'Turn ' + origin.turn : 'Opening hand'} · {origin.action}
                </small>
              </>
            )}
          </button>
        )}
        {exit}
      </div>
    </div>
  )
}

function ReviewBoard({
  store,
  practice,
  back,
  retry,
  timeline,
  onReportBug,
}: {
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
  historyEvent,
  timelineScroll,
  onReportBug,
}: {
  onReportBug: () => void
  journal: TranscriptBundle
  config: GreStartConfig
  close: () => void
  finished: boolean
  initialTurn?: number
  historyEvent?: { id: number; stateId: number }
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
        const exact = historyEvent
          ? stops.findIndex(
              (m) =>
                m.turn === initialTurn &&
                m.eventId === historyEvent.id &&
                m.stateId === historyEvent.stateId,
            )
          : -1
        if (historyEvent && exact < 0) {
          setError('This event is unavailable. Showing the turn instead.')
        }
        setIndex(exact >= 0 ? exact : (landing?.focus ?? 0))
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
  }, [journal, store, source, initialTurn, historyEvent])
  useLayoutEffect(() => {
    if (current && !practice) {
      source.seek(current.frame)
    }
  }, [current, practice, source])
  const [watching, setWatching] = useState(false)
  useEffect(() => {
    if (!watching || !current) {
      return
    }
    const next = moments.findIndex(
      (m, i) =>
        i > index && m.turn === current.turn && highlight(moments, i) && m.frame !== current.frame,
    )
    const timer = window.setTimeout(() => {
      if (next < 0) {
        setWatching(false)
      } else {
        setIndex(next)
      }
    }, 1150)
    return () => window.clearTimeout(timer)
  }, [watching, current, index, moments])
  function back() {
    setWatching(false)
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
  const origin = current && practiceStart(moments, index)
  async function play() {
    if (!origin?.answer) {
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
        origin.answer,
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
  const exitLabel = finished ? 'Back to result' : 'Back to game'
  const practiceControls = (
    <section className={styles.practice} aria-label="Practice controls" data-practice-controls="">
      <strong>Practice · {origin?.turn ? 'Turn ' + origin.turn : 'Opening hand'}</strong>
      <button type="button" onClick={() => void play()}>
        <span aria-hidden="true">↻</span> Retry
      </button>
      <button type="button" onClick={back}>
        Back to review
      </button>
      <button type="button" onClick={close}>
        {exitLabel}
      </button>
    </section>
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
          timeline={practiceControls}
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
                  return t ? turnPreview(moments, t.focus) : undefined
                }}
              />
            }
          />
          <Timeline
            moments={moments}
            index={index}
            choose={choose}
            origin={origin}
            play={() => void play()}
            status={status}
            error={error}
            watching={watching}
            watch={(i) => {
              if (i !== undefined) {
                choose(i)
              }
              setWatching(i !== undefined)
            }}
            exit={
              <button className={styles.exit} type="button" onClick={close}>
                <span aria-hidden="true">←</span>
                {exitLabel}
              </button>
            }
            cancel={back}
          />
        </>
      ) : (
        <div role="status" className={styles.stopped}>
          {status}
          <button className={styles.exit} type="button" onClick={close}>
            {exitLabel}
          </button>
        </div>
      )}
    </section>
  )
}
