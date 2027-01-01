import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { mountSurface } from './mount'
import type { RecapNotice } from './playback'
import type { TableFrame } from './session'

export type Recap = RecapNotice & { play: () => void; anchor?: DOMRect }

export function Surface({
  frame,
  silent,
  watchOnly,
  onRecap,
  matchId,
  onZoom,
}: {
  frame: TableFrame
  silent: boolean
  watchOnly: boolean
  onRecap: (value: Recap | null) => void
  matchId: string
  onZoom?: (matchId: string, zoomed: boolean) => void
}) {
  const element = useRef<HTMLDivElement>(null)
  const [fallback, setFallback] = useState(false)
  const renderer = useRef<ReturnType<typeof mountSurface> | null>(null)
  useLayoutEffect(() => {
    const table = mountSurface(
      element.current!,
      silent,
      (notice, anchor) => {
        onRecap(notice ? { ...notice, play: table.replay, anchor } : null)
      },
      fallback,
      () => setFallback(true),
      onZoom && ((zoomed) => onZoom(matchId, zoomed)),
    )
    renderer.current = table
    return () => {
      renderer.current = null
      table.dispose()
    }
  }, [silent, onRecap, fallback, matchId, onZoom])
  useLayoutEffect(() => {
    const table = renderer.current
    // Nested card roots commit outside the parent React render. Only the
    // mounted table can receive a frame after navigation or recovery.
    queueMicrotask(() => {
      if (table && renderer.current === table) {
        table.update(frame)
      }
    })
  }, [frame, silent, fallback])
  // Inert leaves nothing on the table to click, focus or type at. Reading a card still follows the pointer.
  useEffect(() => {
    const board = element.current?.parentElement
    if (!watchOnly || !board) {
      return
    }
    const listening = new AbortController()
    for (const event of ['pointermove', 'pointerleave'] as const) {
      board.addEventListener(
        event,
        ({ clientX, clientY }) => renderer.current?.readAt(clientX, clientY),
        { signal: listening.signal },
      )
    }
    return () => listening.abort()
  }, [watchOnly])
  return <div className="tabletop-surface" inert={watchOnly} ref={element} />
}
