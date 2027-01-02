import { useEffect, useState, type ReactNode } from 'react'
import type { TranscriptFrameSource } from '@engine/replay/gre-transcript'
import { cx } from '@shared/react/cx'
import { nextStackRun, type ReplayTimeline } from './replay-timeline'
import styles from './Replay.module.css'

/** Slow enough to read a board between frames; the transport can outrun it. */
export const STEP_MS = 200

export function ReplayControls({
  source,
  timeline,
  label,
  linked,
  seek,
  start,
  children,
}: {
  source: TranscriptFrameSource
  timeline: ReplayTimeline
  label: string
  linked: boolean
  seek: (frame: number) => void
  start: () => void
  children: ReactNode
}) {
  const position = source.position
  const atEnd = position.index >= position.total
  const [linkStatus, setLinkStatus] = useState('')
  const stackHere = timeline.occupied[position.index - 1] === true

  const turn = timeline.turns.filter((t) => t.frame <= position.index).at(-1)
  const href = new URL(location.href)
  href.hash = 'f=' + position.index
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(href.href)
      setLinkStatus('Copied')
    } catch {
      setLinkStatus('Copy failed')
    }
  }
  useEffect(() => {
    setLinkStatus('')
  }, [position.index])

  return (
    <section
      className={cx(styles.transport, position.playing && styles.dim)}
      aria-label="Replay transport"
    >
      <button
        onClick={() => seek(position.index - 1)}
        disabled={position.index <= 1}
        aria-label="Step back"
      >
        ◀
      </button>
      <button
        className={styles.primary}
        onClick={() => {
          if (!atEnd && position.playing) {
            source.pause()
          } else {
            start()
          }
        }}
      >
        {atEnd ? 'Replay' : position.playing ? 'Pause' : 'Play'}
      </button>
      <button onClick={() => seek(position.index + 1)} disabled={atEnd} aria-label="Step forward">
        ▶
      </button>

      {timeline.turns.length > 0 && (
        <select
          aria-label="Turn"
          value={turn?.frame ?? ''}
          onChange={(e) => seek(Number(e.target.value))}
        >
          {!turn && (
            <option disabled value="">
              Opening
            </option>
          )}
          {timeline.turns.map((t) => (
            <option key={t.frame} value={t.frame}>
              Turn {t.turn}
            </option>
          ))}
        </select>
      )}
      <div className={styles.track}>
        <input
          className={styles.scrub}
          type="range"
          min={1}
          max={position.total}
          value={position.index}
          onChange={(event) => seek(Number(event.currentTarget.value))}
          aria-label="Scrub"
        />
        {/* Where the stack is occupied. Without these the moments worth
              watching are a fraction of the frames and impossible to find. */}
        <div className={styles.marks} aria-hidden="true">
          {timeline.runs.map((run) => (
            <span
              key={run.start}
              className={styles.mark}
              style={{
                left: `${(run.start / position.total) * 100}%`,
                width: `${Math.max(((run.end - run.start + 1) / position.total) * 100, 0.5)}%`,
              }}
            />
          ))}
        </div>
      </div>

      <button
        className={cx(styles.jump, stackHere && styles.jumpActive)}
        onClick={() => seek(nextStackRun(timeline, position.index)!)}
        disabled={timeline.runs.length === 0}
        title="Jump to the next spell on the stack"
      >
        Stack ▸
      </button>

      <select
        aria-label="Playback speed"
        value={STEP_MS / source.intervalMs}
        onChange={(e) => source.setStepMs(STEP_MS / Number(e.target.value))}
      >
        {[0.5, 1, 2, 4].map((speed) => (
          <option key={speed} value={speed}>
            {speed}×
          </option>
        ))}
      </select>
      <output className={styles.readout}>{label}</output>
      {linked && (
        <button onClick={() => void copyLink()} title="Copy link to this moment">
          {linkStatus || 'Copy link'}
        </button>
      )}
      {linked && window.self !== window.top && (
        <a href={href.href} target="_blank" rel="noreferrer">
          Expand
        </a>
      )}
      {children}
    </section>
  )
}
