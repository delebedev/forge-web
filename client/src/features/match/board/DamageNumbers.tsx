import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { BoardPresentation } from '@engine/runtime/snapshot'
import styles from './DamageNumbers.module.css'

const FLOAT_MS = 1600

type Hit = { id: number; amount: number; left: number; top: number; key: string }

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

export function pendingHits(presentation: BoardPresentation, last?: number) {
  const after = last ?? (presentation.openingBatch ? -1 : presentation.seq - 1)
  return (presentation.damageSteps ?? [presentation]).flatMap((entry) =>
    entry.seq > after && entry.seq <= presentation.seq
      ? entry.hints.filter((h) => h.kind === 'damage' && h.amount)
      : [],
  )
}

export function replaceHits(current: Hit[], next: Hit[]) {
  return [...current.filter((hit) => !next.some((item) => item.id === hit.id)), ...next]
}

export function HitLabels({ hits }: { hits: Hit[] }) {
  return (
    <>
      {hits.map(({ key, id, left, top, amount }) => (
        <span
          key={key}
          data-damage-recipient={id}
          className={styles.lifeDelta}
          style={{ left, top, animationDuration: FLOAT_MS + 'ms' }}
        >
          −{amount}
        </span>
      ))}
    </>
  )
}

// Keep numbers alive for the life-delta animation even after the next frame arrives.
export function DamageNumbers({
  rootRef,
  presentation,
}: {
  rootRef: RefObject<HTMLElement | null>
  presentation?: BoardPresentation
}) {
  const [hits, setHits] = useState<Hit[]>([])
  const last = useRef<number | undefined>(undefined)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useLayoutEffect(() => {
    const active = timers.current
    return () => {
      active.forEach(clearTimeout)
      active.clear()
      last.current = undefined
    }
  }, [])
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root || !presentation || last.current === presentation.seq) {
      return
    }
    const hints = pendingHits(presentation, last.current)
    last.current = presentation.seq
    if (!hints.length || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const next = positionHits(
      { seq: presentation.seq, hints },
      root.getBoundingClientRect(),
      (id) => {
        const card = root.querySelector<HTMLElement>(
          `[data-zone="battlefield"] [data-card][data-instance-id="${id}"]`,
        )
        // The presentation is committed before the surface replaces its
        // rows, so a lethal hit still has the departing card's rectangle.
        return card?.getClientRects().length ? card.getBoundingClientRect() : undefined
      },
    )
    if (!next.length) {
      return
    }
    setHits((current) => replaceHits(current, next))
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      setHits((current) => current.filter((hit) => !next.includes(hit)))
    }, FLOAT_MS)
    timers.current.add(timer)
  }, [presentation, rootRef])
  return hits.length ? (
    <div className={styles.motionLayer} aria-hidden="true">
      <HitLabels hits={hits} />
    </div>
  ) : null
}
