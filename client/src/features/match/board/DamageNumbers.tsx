import { createRoot } from 'react-dom/client'
import { CASUALTY_MS } from '@engine/state/presentation-policy'
import type { BoardPresentation } from '@engine/runtime/snapshot'
import styles from './DamageNumbers.module.css'

const FLOAT_MS = 1600

type Hit = { id: number; amount: number; left: number; top: number; key: string; departed?: string }

export function positionHits(
  { seq, hints }: Pick<BoardPresentation, 'seq' | 'hints'>,
  board: Pick<DOMRect, 'left' | 'top'>,
  rectFor: (id: number) => DOMRect | undefined,
): Hit[] {
  const rows = new Map<number, number>()
  const hits: Hit[] = []
  for (const hint of hints) {
    if (hint.kind !== 'damage' || !hint.amount || hint.amount <= 0) {
      continue
    }
    for (const id of hint.affectedIds) {
      const rect = rectFor(id)
      if (!rect) {
        continue
      }
      const row = rows.get(id) ?? 0
      rows.set(id, row + 1)
      hits.push({
        key: [seq, id, row].join('-'),
        id,
        amount: hint.amount,
        left: rect.left - board.left + rect.width * 0.64,
        top: rect.top - board.top + rect.height * 0.36 + row * 22,
      })
    }
  }
  return hits
}

/** Hints the board has not shown yet, including those of skipped frames. */
function pendingHints(presentation: BoardPresentation, last?: number) {
  const after = last ?? (presentation.openingBatch ? -1 : presentation.seq - 1)
  return (presentation.lastingSteps ?? [presentation]).flatMap((entry) =>
    entry.seq > after && entry.seq <= presentation.seq ? entry.hints : [],
  )
}

export function pendingHits(presentation: BoardPresentation, last?: number) {
  return pendingHints(presentation, last).filter((h) => h.kind === 'damage' && h.amount)
}

export function pendingChances(presentation: BoardPresentation, last?: number) {
  return pendingHints(presentation, last).flatMap((h) => h.chance ?? [])
}

export function replaceHits(current: Hit[], next: Hit[]) {
  return [...current.filter((hit) => !next.some((item) => item.id === hit.id)), ...next]
}

export function HitLabels({ hits }: { hits: Hit[] }) {
  return (
    <>
      {hits.map(({ key, id, left, top, amount, departed }) => (
        <span
          key={key}
          data-damage-recipient={id}
          data-departed={departed}
          className={styles.lifeDelta}
          style={{ left, top, animationDuration: (departed ? CASUALTY_MS : FLOAT_MS) + 'ms' }}
        >
          −{amount}
        </span>
      ))}
    </>
  )
}

// Sample the outgoing pieces before the next scene replaces them. Live
// playback and a recap use the same geometry, including a lethal hit.
export function mountDamageNumbers(surface: HTMLElement, signal: AbortSignal) {
  const layer = document.createElement('div')
  layer.className = styles.motionLayer
  layer.setAttribute('aria-hidden', 'true')
  surface.append(layer)
  const root = createRoot(layer)
  const timers = new Set<number>()
  let hits: Hit[] = []
  function clear() {
    for (const timer of timers) {
      clearTimeout(timer)
    }
    timers.clear()
    hits = []
    if (!signal.aborted) {
      root.render(null)
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      clear()
      layer.remove()
      queueMicrotask(() => root.unmount())
    },
    { once: true },
  )

  function show(
    frame: Pick<BoardPresentation, 'seq' | 'hints'>,
    contact: (id: number) => DOMRect | undefined,
    remains: (id: number) => boolean,
  ) {
    if (signal.aborted) {
      return
    }
    const next = positionHits(frame, surface.getBoundingClientRect(), (id) => {
      const card = surface.querySelector<HTMLElement>(
        `[data-zone="battlefield"] [data-card][data-instance-id="${id}"]`,
      )
      return (
        contact(id) ?? (card?.getClientRects().length ? card.getBoundingClientRect() : undefined)
      )
    })
    if (!next.length) {
      return
    }
    // Survivors can reflow under a lethal hit. Keep the departed piece's
    // public label with its number until the hit fades.
    for (const hit of next) {
      if (!remains(hit.id)) {
        hit.departed = surface.querySelector<HTMLElement>(
          `[data-piece][data-instance-id="${hit.id}"]`,
        )?.dataset['card']
      }
    }
    hits = replaceHits(hits, next)
    root.render(<HitLabels hits={hits} />)
    const timer = window.setTimeout(() => {
      timers.delete(timer)
      hits = hits.filter((hit) => !next.includes(hit))
      root.render(<HitLabels hits={hits} />)
    }, FLOAT_MS)
    timers.add(timer)
  }
  return { show, clear }
}
