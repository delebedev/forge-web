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
import styles from './GameReview.module.css'

type Practice = Awaited<ReturnType<typeof openPractice>>

function LifeTimeline({
  moments,
  index,
  choose,
}: {
  moments: Moment[]
  index: number
  choose: (index: number) => void
}) {
  const life = moments[index]?.life
  if (!life || moments.length < 2 || moments.some((m) => !m.life)) {
    return null
  }
  const scores = moments.flatMap((m) => m.life!)
  const low = Math.min(0, ...scores),
    high = Math.max(1, ...scores)
  const x = (i: number) => 5 + (250 * i) / (moments.length - 1)
  const y = (v: number) => 6 + (48 * (high - v)) / (high - low)
  return (
    <div className={styles.timeline}>
      <div>
        <b>Life</b>
        <span>You {life[0]}</span>
        <span>Opponent {life[1]}</span>
      </div>
      <svg viewBox="0 0 260 60" preserveAspectRatio="none" aria-hidden="true">
        <path d="M5 30H255 M5 54H255" stroke="var(--public-line)" strokeDasharray="3 4" />
        <path d={'M' + x(index) + ' 0V60'} stroke="var(--ink)" opacity=".6" />
        {[1, 0].map((seat) => (
          <g key={seat} stroke={seat ? 'var(--public-accent)' : '#9ad7cb'}>
            <path
              d={moments
                .map((m, i) => (i ? 'H' : 'M') + x(i) + (i ? 'V' : ' ') + y(m.life![seat]!))
                .join(' ')}
              fill="none"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <circle
              cx={x(index)}
              cy={y(life[seat]!)}
              r="3.5"
              fill="var(--public-surface)"
              strokeWidth="2"
            />
          </g>
        ))}
      </svg>
      <input
        type="range"
        aria-label="Scrub through game"
        aria-valuetext={'Turn ' + moments[index]!.turn + ' · ' + moments[index]!.action}
        min={0}
        max={moments.length - 1}
        value={index}
        onChange={(e) => choose(e.target.valueAsNumber)}
      />
    </div>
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
}: {
  journal: TranscriptBundle
  config: GreStartConfig
  close: () => void
  finished: boolean
}) {
  const [store] = useState(() => GreStore.practice())
  const [source] = useState(() => new TranscriptFrameSource(journal))
  const [moments, setMoments] = useState<Moment[]>([])
  const [index, setIndex] = useState(0)
  const [practice, setPractice] = useState<Practice>()
  const [status, setStatus] = useState('Loading game…')
  const [error, setError] = useState('')
  const branch = useRef<AbortController | null>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const current = moments[index]
  const { hideCardArt } = useBoardView()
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
        setIndex(
          Math.max(
            0,
            stops.findIndex((m) => m.turn === last?.turn && !!m.answer),
          ),
        )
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
  }, [journal, store, source])
  useLayoutEffect(() => {
    if (current && !practice) {
      source.seek(current.frame)
      selected.current?.scrollIntoView({ block: 'nearest' })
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
        document.querySelector('dialog[open]')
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
  const turns = moments.flatMap((stop, i) => (stop.turn === moments[i - 1]?.turn ? [] : [i]))
  return (
    <section className={styles.room} aria-label="Game review">
      <header className={styles.header}>
        <button type="button" onClick={practice ? back : close}>
          ← {practice ? 'Back to review' : finished ? 'Result' : 'Back to game'}
        </button>
        <strong>
          {practice ? (
            <>
              Practice · {current?.turn ? 'Turn ' + current.turn : 'Opening hand'}
              <span>Original move · {current?.action}</span>
            </>
          ) : (
            'Game review'
          )}
        </strong>
        {practice ? (
          <button type="button" onClick={() => void play()}>
            Try again
          </button>
        ) : (
          <span>Original game</span>
        )}
      </header>
      <div className={styles.body}>
        <div className={styles.table}>
          {practice ? (
            <ReviewBoard
              key="practice"
              store={practice.store}
              practice={practice}
              back={back}
              retry={() => void play()}
            />
          ) : (
            current && <ReviewBoard key="review" store={store} back={back} />
          )}
        </div>
        {!practice && (
          <aside className={styles.panel} aria-label="Recorded choices">
            <div className={styles.nav}>
              <button
                type="button"
                aria-label="Previous choice"
                disabled={!index}
                onClick={() => choose(index - 1)}
              >
                ‹
              </button>
              <select
                aria-label="Jump to turn"
                value={current?.turn ?? ''}
                onChange={(event) =>
                  choose(moments.findIndex((m) => m.turn === Number(event.target.value)))
                }
              >
                {turns.map((i) => (
                  <option key={i} value={moments[i]!.turn}>
                    {moments[i]!.turn ? 'Turn ' + moments[i]!.turn : 'Opening hand'}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Next choice"
                disabled={index >= moments.length - 1}
                onClick={() => choose(index + 1)}
              >
                ›
              </button>
            </div>
            <LifeTimeline moments={moments} index={index} choose={choose} />
            <div className={styles.list}>
              {moments.map((stop, i) => (
                <div key={stop.frame + '-' + i}>
                  {stop.turn !== moments[i - 1]?.turn && (
                    <h3>
                      {stop.turn
                        ? 'Turn ' +
                          stop.turn +
                          ' · ' +
                          (stop.seat === journal.viewerSeatId
                            ? 'You'
                            : config.additionalAiDecks?.length
                              ? 'Seat ' + stop.seat
                              : 'Opponent')
                        : 'Opening hand'}
                    </h3>
                  )}
                  <button
                    type="button"
                    data-watch={!stop.answer || undefined}
                    ref={index === i ? selected : null}
                    aria-current={index === i ? 'step' : undefined}
                    onClick={() => choose(i)}
                  >
                    {stop.image && !hideCardArt && (
                      <img alt="" loading="lazy" src={artCropUrl(stop.image)} />
                    )}
                    <span>
                      {stop.turn > 0 && <small>{stop.phase}</small>}
                      {stop.action}
                    </span>
                  </button>
                </div>
              ))}
            </div>
            <footer className={styles.footer}>
              <span role="status">
                {status || error || current?.reason || (
                  <>Practice starts before this move. Your original game stays unchanged.</>
                )}
              </span>
              {status && current ? (
                <button type="button" onClick={back}>
                  Cancel
                </button>
              ) : (
                current &&
                !current.reason && (
                  <button type="button" className={styles.primary} onClick={() => void play()}>
                    Play from here
                  </button>
                )
              )}
            </footer>
          </aside>
        )}
      </div>
    </section>
  )
}
