import { ForgeHint, ForkIcon } from './ForgeHint'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { reviewEvents } from '@shared/observability/analytics-review'
import {
  BrowserRecoveryError,
  BROWSER_RECOVERY_TIMEOUT_MS,
} from '@engine/worker/browser-match-recovery'
import { TurnStrip } from './TurnStrip'
import { useReviewNavigation } from './useReviewNavigation'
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
  list,
  moments,
  index,
  choose,
  play,
  origin,
  status,
  error,
  cancel,
  exit,
}: {
  exit: ReactNode
  list: RefObject<HTMLDivElement | null>
  moments: Moment[]
  index: number
  choose: (index: number) => void
  origin?: Moment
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
  const [all, setAll] = useState(false)
  const rows = moments.slice(start, start + count).map((m, i) => ({ m, i: start + i }))
  const shown = rows.filter(({ i }) => all || i === index || highlight(moments, i))
  const showHint =
    origin === current && (current.kind === 'Cast' || current.kind === 'Play' || current.coachable)
  const info =
    status || error || (!origin && (current.reason ?? 'No playable choice has been recorded yet.'))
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
  }, [list, index, all])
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
          <button
            type="button"
            className={styles.primary}
            onClick={play}
            disabled={!origin}
            aria-description={showHint ? 'Ask Forge in practice' : undefined}
          >
            {!origin || origin === current ? (
              <>
                Play from here
                {showHint && (
                  <small aria-hidden="true" className={styles.hintNote}>
                    <ForkIcon /> Ask Forge in practice
                  </small>
                )}
              </>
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
  timeline: ReactNode | ((board: BoardSnapshot) => ReactNode)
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
  if (practice && !board.gameOver && board.connectionClose) {
    return (
      <div role="alert" className={styles.stopped}>
        Practice stopped. Your original game is unchanged.{' '}
        <div className={styles.retries}>
          <button type="button" onClick={back}>
            Back to review
          </button>
          <button type="button" className={styles.primary} onClick={retry}>
            Try again
          </button>
        </div>
      </div>
    )
  }
  return (
    <Board
      board={board}
      timeline={typeof timeline === 'function' ? timeline(board) : timeline}
      onReportBug={onReportBug}
      interactive={!!practice}
      soloReview={!practice}
      replay={!practice}
      commands={
        priority && board.connected && !board.gameOver && !board.presentation?.lagging
          ? boardCommands(store, priority, board.prompt)
          : undefined
      }
      stops={settings?.stops}
      defaultStops={settings?.defaultStops}
      onResetStops={priority ? (scope) => void priority.resetStops(scope) : undefined}
      fullControl={settings?.fullControl}
      onToggleStop={priority ? (key) => void priority.toggleStop(key) : undefined}
      onFullControl={priority ? (enabled) => void priority.setFullControl(enabled) : undefined}
      onStopPassing={settings?.passing ? () => void priority?.cancelYield() : undefined}
      outcomeExtra={
        <button data-primary="" type="button" onClick={back}>
          Back to review
        </button>
      }
    />
  )
}

export default function GameReview({
  journal,
  config,
  close: leave,
  events,
  finished,
  initialTurn,
  historyEvent,
  timelineScroll,
  onReportBug,
}: {
  onReportBug: () => void
  journal: TranscriptBundle
  config: GreStartConfig
  events?: ReturnType<typeof reviewEvents>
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
  const navigated = useRef(false)
  const current = moments[index]
  function close() {
    events?.report(practice ? 'practice-close' : 'close')
    leave()
  }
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
        events?.report(stops.length ? 'ready' : 'empty')
        setMoments(stops)
        setStatus(stops.length ? '' : 'No choices recorded yet.')
      })
      .catch(() => {
        if (active) {
          events?.report('failed')
          setStatus('This game could not be loaded.')
        }
      })
    return () => {
      active = false
      branch.current?.abort()
      source.stop()
      store.clearSession()
    }
  }, [journal, store, source, initialTurn, historyEvent, events])
  useLayoutEffect(() => {
    if (current && !practice) {
      source.seek(current.frame)
    }
  }, [current, practice, source])
  function back() {
    if (practice) {
      events?.report('practice-back')
    }
    discard()
  }
  function discard() {
    branch.current?.abort()
    branch.current = null
    setPractice(undefined)
    setStatus('')
    setError('')
  }
  function choose(next: number) {
    back()
    if (next !== index && !navigated.current) {
      navigated.current = true
      events?.report('navigate')
    }
    setIndex(next)
  }
  const list = useReviewNavigation(index, moments.length, !!practice, choose, close)
  const origin = current && practiceStart(moments, index)
  async function play() {
    if (!origin?.answer) {
      return
    }
    discard()
    const controller = new AbortController()
    const attempt = events?.practice(controller.signal, origin === current, origin.turn)
    branch.current = controller
    setStatus('Opening practice…')
    function timeout() {
      if (branch.current === controller) {
        attempt?.finish('timeout')
        discard()
        setError('Opening took too long. Try again.')
      }
    }
    let timer = setTimeout(timeout, BROWSER_RECOVERY_TIMEOUT_MS)
    try {
      const game = await openPractice(
        config,
        journal,
        origin.answer,
        controller.signal,
        (done, total) => {
          if (branch.current === controller && !controller.signal.aborted) {
            clearTimeout(timer)
            timer = setTimeout(timeout, BROWSER_RECOVERY_TIMEOUT_MS)
            setStatus('Replaying moves · ' + done + ' / ' + total)
          }
        },
        attempt,
      )
      if (!controller.signal.aborted) {
        attempt?.finish('ready')
        setPractice(game)
        setStatus('')
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        attempt?.finish(
          'failed',
          error instanceof BrowserRecoveryError ? error.reason : 'replay-threw',
        )
        discard()
        setError('We couldn’t verify this position. Try another choice.')
      }
    } finally {
      clearTimeout(timer)
    }
  }
  const turns = timelineTurns(moments)
  const target = (turn: number) => turns.find((t) => moments[t.start]?.turn === turn)
  const exitLabel = finished ? 'Back to result' : 'Back to game'
  const controls = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (practice && document.activeElement === document.body) {
      controls.current?.focus({ preventScroll: true })
    }
  }, [practice])
  function practiceControls(board: BoardSnapshot) {
    if (!practice) {
      return null
    }
    const decision = practice.store.decisionHorizon
    return (
      <section
        ref={controls}
        tabIndex={-1}
        className={styles.practice}
        aria-label="Practice controls"
        data-practice-controls=""
      >
        <strong>Practice · {origin?.turn ? 'Turn ' + origin.turn : 'Opening hand'}</strong>
        <ForgeHint
          ask={practice.ask}
          board={board}
          store={practice.store}
          original={decision?.promptKey === practice.restoredKey ? origin : undefined}
        />
        <button type="button" onClick={back}>
          Back to review
        </button>
        <button type="button" onClick={close}>
          {exitLabel}
        </button>
      </section>
    )
  }
  return (
    <section
      className={`${styles.room} rr-block`}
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
            list={list}
            moments={moments}
            index={index}
            choose={choose}
            origin={origin}
            play={() => void play()}
            status={status}
            error={error}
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
