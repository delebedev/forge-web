import {
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react'
import { PanZoomSurface, type PanZoomHandle } from '../../PanZoomSurface'
import type { Size } from '../../pan-zoom'
import styles from './Board.module.css'

/** The phone layouts of Board.module.css, upright and on its side; keep the two in step. */
export const PHONE_BOARD_QUERY = '(max-width: 600px), (max-height: 500px)'
/** The upright phone alone: a puzzle board keeps its lanes as they are on a phone held sideways. */
export const UPRIGHT_PHONE_QUERY = '(max-width: 600px)'

export type BattlefieldCanvasHandle = {
  /** Brings an element of the canvas into view; false when the canvas is off. */
  reveal: (element: Element) => boolean
}

function subscribeTo(query: string) {
  return (onChange: () => void) => {
    if (typeof matchMedia === 'undefined') {
      return () => {}
    }
    const list = matchMedia(query)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }
}

function useMediaQuery(query: string): boolean {
  const subscribe = useMemo(() => subscribeTo(query), [query])
  return useSyncExternalStore(
    subscribe,
    () => typeof matchMedia !== 'undefined' && matchMedia(query).matches,
    () => false,
  )
}

/**
 * On a phone the battlefield lanes render at a fixed logical size (set in
 * Board.module.css, `.laneCanvas`) inside a pan-and-zoom surface fitted to the
 * space the board leaves them. Elsewhere the lanes render as they are.
 */
export function BattlefieldCanvas({
  query,
  columns,
  children,
  ref,
}: {
  /** Where the canvas is on: PHONE_BOARD_QUERY, or UPRIGHT_PHONE_QUERY for a puzzle board. */
  query: string
  /** Cards in the widest creature row: the canvas widens to keep them at full size. */
  columns: number
  children: ReactNode
  ref?: Ref<BattlefieldCanvasHandle>
}) {
  const enabled = useMediaQuery(query)
  const surfaceRef = useRef<PanZoomHandle>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })

  useImperativeHandle(
    ref,
    () => ({
      reveal: (element) => {
        if (!enabled) {
          return false
        }
        surfaceRef.current?.reveal(element)
        return true
      },
    }),
    [enabled],
  )

  // The canvas is at least its logical size and widens with the widest creature row.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!enabled || !canvas) {
      return
    }
    const measure = () =>
      setSize((current) =>
        current.width === canvas.offsetWidth && current.height === canvas.offsetHeight
          ? current
          : { width: canvas.offsetWidth, height: canvas.offsetHeight },
      )
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [enabled])

  return (
    <PanZoomSurface
      ref={surfaceRef}
      enabled={enabled}
      contentWidth={size.width}
      contentHeight={size.height}
      label="Battlefield view"
    >
      {enabled ? (
        <div
          ref={canvasRef}
          className={styles.laneCanvas}
          style={{ '--canvas-columns': Math.max(columns, 1) } as CSSProperties}
        >
          {children}
        </div>
      ) : (
        children
      )}
    </PanZoomSurface>
  )
}
