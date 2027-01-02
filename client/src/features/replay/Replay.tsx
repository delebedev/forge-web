/** A read-only GRE board. Only the landing preview runs unattended. */
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { positionOf } from '@shell/chrome-derive'
import { greNormalizer } from '@engine/replay/gre-enum-names'
import { GreStore } from '@engine/runtime/gre-store'
import { humanDwellPolicy, NO_DWELL } from '@engine/state/presentation-policy'
import {
  TranscriptFrameSource,
  parseTranscriptBundle,
  attachTranscript,
  transcriptCardMeta,
  type TranscriptBundle,
  type TranscriptEvent,
  type TranscriptPosition,
} from '@engine/replay/gre-transcript'
import { createExternalStore } from '@shared/react/create-external-store'
import { cx } from '@shared/react/cx'
import { artCropUrl } from '@shared/cards/scryfall'
import { Board, EmptyPlaymat } from '@features/match/tabletop/Board'
import { buildReplayTimeline, linkedFrame, type ReplayTimeline } from './replay-timeline'
import type { CuratedReplay } from './curated-replays'
import { ReplayControls, STEP_MS } from './ReplayControls'
import styles from './Replay.module.css'

const EMPTY_POSITION: TranscriptPosition = {
  index: 0,
  total: 0,
  playing: false,
  batchIndex: 0,
  batchTotal: 0,
}
const EMPTY_TIMELINE: ReplayTimeline = { occupied: [], runs: [], turns: [], batchEnds: [] }

/** How long the last board of a recorded game stays before it starts again. */
const END_DWELL_MS = 3_000

/** The longest a recorded game waits for the art of its first board. */
const ART_WAIT_MS = 2_000

export function Replay({
  curated,
  recording,
  startAtEnd = false,
  loop,
}: {
  recording?: TranscriptBundle
  startAtEnd?: boolean
  curated?: CuratedReplay
  loop?: boolean
}) {
  const preview = !!curated
  const [{ store, external }] = useState(() => {
    const store = new GreStore()
    return { store, external: createExternalStore(store) }
  })
  const board = useSyncExternalStore(external.subscribe, external.getSnapshot, external.getSnapshot)

  const sourceRef = useRef<TranscriptFrameSource | null>(null)
  const loadGeneration = useRef(0)
  const [position, setPosition] = useState<TranscriptPosition>(EMPTY_POSITION)
  const [timeline, setTimeline] = useState<ReplayTimeline>(EMPTY_TIMELINE)

  const [bundleInfo, setBundleInfo] = useState<TranscriptBundle | null>(null)
  const [selectedChoice, setSelectedChoice] = useState<TranscriptEvent | null>(null)
  const [error, setError] = useState('')
  const [started, setStarted] = useState(false)
  const loaded = position.total > 0
  const atEnd = loaded && position.index >= position.total
  const load = useCallback(
    async (raw: unknown) => {
      const generation = ++loadGeneration.current
      try {
        const bundle = parseTranscriptBundle(raw)
        sourceRef.current?.stop()
        const source = new TranscriptFrameSource(bundle, {
          playback: curated ? 'message' : 'batch',
          stepMs: STEP_MS,
          onPosition: setPosition,
        })
        await source.ready()
        if ((recording || curated) && !source.frames.length) {
          throw new Error('No replay frames were retained.')
        }
        const nextTimeline = preview
          ? EMPTY_TIMELINE
          : buildReplayTimeline(source.frames, await greNormalizer())
        if (preview) {
          await openingArt(bundle, source)
        }
        if (generation !== loadGeneration.current) {
          source.stop()
          return
        }
        // A saved position should land immediately, even after a long combat.
        const dwell = startAtEnd ? NO_DWELL : humanDwellPolicy()
        store.setDwellPolicy({
          dwellFor: (step) => (dwell.dwellFor(step) * source.intervalMs) / STEP_MS,
        })
        attachTranscript(store, source)
        sourceRef.current = source
        setTimeline(nextTimeline)
        setBundleInfo(bundle)
        setError('')
        setStarted(!!curated || !!recording)
        if (curated || recording) {
          if (preview) {
            source.seek(openingFrame(source))
          } else {
            openMoment(source, nextTimeline, startAtEnd, setError)
          }
        }
        setSelectedChoice(null)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not read that transcript')
      }
    },
    [store, curated, recording, preview, startAtEnd],
  )

  useEffect(() => {
    if (recording) {
      void load(recording)
      return
    }
    const src =
      curated?.url ??
      (import.meta.env.DEV ? new URLSearchParams(location.search).get('src')?.trim() : null)
    if (!src) {
      return
    }
    const controller = new AbortController()
    void fetch(src, { signal: controller.signal })
      .then((response) =>
        response.ok ? response.json() : Promise.reject(new Error('The game could not be loaded.')),
      )
      .then(async (raw) => {
        if (!controller.signal.aborted) {
          await load(raw)
        }
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) {
          setError(cause.message)
        }
      })
    return () => controller.abort()
  }, [load, curated, recording])

  useEffect(
    () => () => {
      loadGeneration.current += 1
      sourceRef.current?.stop()
      external.destroy()
    },
    [external],
  )

  // A recorded game plays in a loop, and waits while nobody sees it.
  useEffect(() => {
    if (!preview) {
      return
    }
    let restart: ReturnType<typeof setTimeout> | undefined
    function updatePlayback() {
      clearTimeout(restart)
      const recorded = sourceRef.current
      if (!loop || document.hidden) {
        recorded?.pause()
      } else if (recorded && atEnd) {
        restart = setTimeout(() => recorded.seek(openingFrame(recorded)), END_DWELL_MS)
      } else {
        recorded?.play()
      }
    }
    updatePlayback()
    document.addEventListener('visibilitychange', updatePlayback)
    return () => {
      clearTimeout(restart)
      document.removeEventListener('visibilitychange', updatePlayback)
      sourceRef.current?.pause()
    }
  }, [preview, loop, loaded, atEnd])

  async function onPickFile(file: File | null): Promise<void> {
    if (!file) {
      return
    }
    try {
      await load(JSON.parse(await file.text()))
    } catch {
      setError(`${file.name} is not a transcript bundle`)
    }
  }

  const source = sourceRef.current
  const misses = source?.misses.length ?? 0
  const inbound = useMemo(
    () => bundleInfo?.events?.filter((event) => event.direction === 'inbound') ?? [],
    [bundleInfo],
  )
  useEffect(() => {
    if (!recording || !source) {
      return
    }
    const navigate = () => {
      setSelectedChoice(null)
      setStarted(true)
      openMoment(source, timeline, startAtEnd, setError)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [recording, source, timeline, startAtEnd])

  function start(): void {
    setError('')
    setStarted(true)
    setSelectedChoice(null)
    if (source && atEnd) {
      seek(Math.max(timeline.openingHand ?? 1, openingFrame(source)))
    }
    source?.play()
  }

  function seek(frame: number) {
    setStarted(true)
    setSelectedChoice(null)
    setError('')
    if (source && frame === source.position.index + 1) {
      source.stepForward()
    } else {
      source?.seek(frame)
    }
  }
  return (
    <div
      className={cx('public-theme rr-block', styles.stage, preview && styles.continuous)}
      aria-label={preview ? 'Game table' : 'Match replay'}
      data-replay-id={curated?.id}
      data-replay-frame={position.index}
    >
      <Board board={board} interactive={false} replay watchOnly={preview} />

      {!started && !curated && (!recording || loaded) && (
        <div className={styles.curtain}>
          <div className={styles.card}>
            <p className={styles.eyebrow}>Transcript replay</p>
            <h1 className={styles.title}>{bundleInfo?.label || 'No transcript loaded'}</h1>
            {bundleInfo?.status && (
              <p
                className={bundleInfo.status.complete ? styles.complete : styles.error}
                role="status"
              >
                {bundleInfo.status.complete
                  ? 'Complete match'
                  : `Incomplete: ${bundleInfo.status.reason}`}
                {bundleInfo.status.truncated && ' · truncated'}
              </p>
            )}
            {loaded ? (
              <>
                <p className={styles.meta}>
                  {bundleInfo?.source && <span className={styles.chip}>{bundleInfo.source}</span>}
                  {position.total} frames · {position.batchTotal} arrivals
                  {timeline.runs.length > 0 && ` · ${timeline.runs.length} stack moments`}
                </p>
                {inbound.length > 0 && (
                  <details className={styles.responses}>
                    <summary>
                      {inbound.length} player choice{inbound.length === 1 ? '' : 's'}
                    </summary>
                    <ol>
                      {inbound.map((event) => (
                        <li key={event.seq}>
                          <button type="button" onClick={() => seekToChoice(event)}>
                            #{event.seq} · seat {event.seatId} · {responseName(event.message)}
                          </button>
                          <details>
                            <summary>Submitted payload</summary>
                            <pre>{JSON.stringify(event.message, null, 2)}</pre>
                          </details>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                <button className={styles.start} onClick={start} autoFocus>
                  Start replay
                </button>
                <p className={styles.hint}>
                  Or step through it frame by frame with the transport below.
                </p>
              </>
            ) : (
              <p className={styles.hint}>
                {bundleInfo
                  ? 'No replay frames were retained.'
                  : 'Load a transcript bundle to watch a game back.'}
              </p>
            )}
            {!recording && (
              <label className={styles.file}>
                {loaded ? 'Load a different transcript' : 'Load transcript'}
                <input
                  type="file"
                  accept=".json,.greplay.json"
                  onChange={(event) => void onPickFile(event.currentTarget.files?.[0] ?? null)}
                />
              </label>
            )}
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
      )}

      {!preview && loaded && source && (
        <ReplayControls
          source={source}
          timeline={timeline}
          label={positionOf(board).label}
          seek={seek}
          start={start}
        >
          {recording && inbound.length > 0 && (
            <button
              onClick={() => {
                source?.pause()
                setStarted(!started)
              }}
            >
              {started ? 'Choices' : 'Board'}
            </button>
          )}

          {started && !curated && !recording && (
            <label className={styles.file}>
              Load
              <input
                type="file"
                accept=".json,.greplay.json"
                onChange={(event) => void onPickFile(event.currentTarget.files?.[0] ?? null)}
              />
            </label>
          )}
        </ReplayControls>
      )}

      {started && error && (
        <p className={styles.warning} role="alert">
          {error}
        </p>
      )}
      {!curated && !error && misses > 0 && (
        <p className={styles.warning} role="status">
          {misses} enum name{misses === 1 ? '' : 's'} in this transcript matched no known value —
          values may be read as defaults.
        </p>
      )}
      {started && !error && !curated && bundleInfo?.status && (
        <p
          className={cx(
            styles.status,
            (!bundleInfo.status.complete || bundleInfo.status.truncated) && styles.incomplete,
          )}
          role="status"
        >
          {recording && !startAtEnd ? recording.label : 'Replay'} · Seat {bundleInfo.viewerSeatId} ·{' '}
          {bundleInfo.status.truncated
            ? 'Truncated'
            : bundleInfo.status.complete
              ? `Complete · ${inbound.length} choices`
              : `Incomplete · ${bundleInfo.status.reason}`}
        </p>
      )}
      {started && selectedChoice && !position.playing && (
        <aside className={styles.choiceInspector} aria-label="Submitted player choice">
          <button
            type="button"
            onClick={() => setSelectedChoice(null)}
            aria-label="Close submitted choice"
          >
            ×
          </button>
          <strong>
            #{selectedChoice.seq} · seat {selectedChoice.seatId} ·{' '}
            {responseName(selectedChoice.message)}
          </strong>
          <details open>
            <summary>Submitted payload</summary>
            <pre>{JSON.stringify(selectedChoice.message, null, 2)}</pre>
          </details>
        </aside>
      )}
      {(preview || (recording && !loaded)) && (
        <div className={styles.loading} data-lifted={loaded || undefined}>
          <EmptyPlaymat />
          {!loaded &&
            (error ? (
              <p role="alert">{error}</p>
            ) : (
              <LoadingStatus overlay title="Opening replay" />
            ))}
        </div>
      )}
    </div>
  )

  function seekToChoice(event: TranscriptEvent): void {
    seek(timeline.batchEnds[event.batchIndex] ?? 0)
    setSelectedChoice(event)
  }
}

/** Loads the art of the first board, so the table does not open on empty frames; a slow network opens it anyway. */
function openingArt(bundle: TranscriptBundle, source: TranscriptFrameSource): Promise<unknown> {
  const { message } = source.frames[openingFrame(source) - 1] ?? {}
  const objects = (message as { gameStateMessage?: { gameObjects?: { grpId?: number }[] } })
    ?.gameStateMessage?.gameObjects
  const cards = transcriptCardMeta(bundle)
  const art = new Set(
    (objects ?? []).flatMap(({ grpId = 0 }) => {
      const url = cards.get(grpId)?.imageUrl
      return url ? [artCropUrl(url)] : []
    }),
  )
  const loads = [...art].map((url) => {
    const image = new Image()
    // The board asks the same way, and so finds the picture in the cache.
    image.crossOrigin = 'anonymous'
    image.src = url
    return image.decode()
  })
  return Promise.race([
    Promise.allSettled(loads),
    new Promise((resolve) => setTimeout(resolve, ART_WAIT_MS)),
  ])
}

function openMoment(
  source: TranscriptFrameSource,
  timeline: ReplayTimeline,
  startAtEnd: boolean,
  setError: (message: string) => void,
) {
  const fallback = startAtEnd
    ? source.frames.length
    : Math.max(timeline.openingHand ?? 1, openingFrame(source))
  const at = linkedFrame(location.hash, timeline, source.frames.length, fallback)
  setError(at === null ? 'This moment is unavailable in this game.' : '')
  source.seek(at ?? fallback)
}

/** The first frame with cards on it. */
function openingFrame(source: TranscriptFrameSource): number {
  const opening = source.frames.findIndex((frame) => {
    const message = frame.message as { gameStateMessage?: { gameObjects?: unknown[] } }
    return (message.gameStateMessage?.gameObjects?.length ?? 0) > 0
  })
  return Math.max(opening + 1, 1)
}

function responseName(raw: unknown): string {
  if (typeof raw !== 'object' || raw === null) {
    return 'Unknown response'
  }
  const value = (raw as Record<string, unknown>)['clientToMatchServiceMessageType']
  if (typeof value === 'string') {
    return value.replace(/^ClientToMatchServiceMessageType_/, '')
  }
  const type = (raw as Record<string, unknown>)['type']
  return typeof type === 'string' ? type.replace(/^ClientMessageType_/, '') : 'Gameplay response'
}
