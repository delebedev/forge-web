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

/** Creature card width bounds when an upright phone sizes the cards to the board's room. */
const FILL_MIN_CARD_W = 56
const FILL_MAX_CARD_W = 132

/**
 * Sizes the canvas's cards to the room: the largest creature width at which the whole battlefield fits,
 * within the bounds. Canvas height and width are each a card width times a constant plus fixed gaps, so
 * scaling the largest width by the room it misses converges in a few synchronous layouts.
 */
function fillCards(canvas: HTMLElement, room: Size): void {
  if (room.width <= 0 || room.height <= 0) {
    return
  }
  canvas.style.setProperty('--canvas-fill-w', `${room.width}px`)
  // From the largest size down, so cards grow back when the board empties or the room returns.
  let width = FILL_MAX_CARD_W
  for (let pass = 0; pass < 8; pass++) {
    canvas.style.setProperty('--canvas-card-w', `${width}px`)
    const missing = Math.min(room.width / canvas.offsetWidth, room.height / canvas.offsetHeight)
    const next = Math.min(FILL_MAX_CARD_W, Math.max(FILL_MIN_CARD_W, Math.floor(width * missing)))
    if (next === width) {
      return
    }
    width = next
  }
  canvas.style.setProperty('--canvas-card-w', `${width}px`)
}

/**
 * The lanes a docked decision is answered on: those holding its candidates, and both creature lanes when
 * creatures are among them or there are none, so a combat or a creature target shows both sides.
 */
function focusLanes(canvas: HTMLElement): Element[] {
  const lanes = [...canvas.children]
  const creatureLanes = lanes.filter((lane) => !lane.classList.contains(styles.landLane))
  const chosen = lanes.filter((lane) => lane.querySelector('[aria-pressed]'))
  return chosen.length === 0 || chosen.some((lane) => creatureLanes.includes(lane))
    ? [...new Set([...creatureLanes, ...chosen])]
    : chosen
}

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
 * On a phone the battlefield lanes render inside a pan-and-zoom surface fitted to the space the board
 * leaves them. Held sideways they keep a fixed logical size (Board.module.css, `.laneCanvas`); upright,
 * the cards take the room there is, as large as the board allows and smaller only as it fills, and a
 * docked decision brings the lanes it is answered on into view at their full size. Elsewhere the lanes
 * render as they are.
 */
export function BattlefieldCanvas({
  query,
  columns,
  focus,
  keepSize = false,
  children,
  ref,
}: {
  /** Where the canvas is on: PHONE_BOARD_QUERY, or UPRIGHT_PHONE_QUERY for a puzzle board. */
  query: string
  /** Cards in the widest creature row: the canvas widens to keep them at full size. */
  columns: number
  /** Names the open docked decision, if any: each new one focuses its lanes; the board refits after. */
  focus?: string
  /** While a stack or combat strip takes room for a moment, the cards keep their size and the board fits. */
  keepSize?: boolean
  children: ReactNode
  ref?: Ref<BattlefieldCanvasHandle>
}) {
  const enabled = useMediaQuery(query)
  const fill = useMediaQuery(UPRIGHT_PHONE_QUERY) && enabled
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

  // The canvas is at least its logical size and widens with the widest creature row. Upright, its cards
  // follow the room the surface has at rest; a docked decision or a passing strip leaves them as they
  // were, so the cards do not jump.
  const resting = focus === undefined && !keepSize
  const restingRef = useRef(resting)
  restingRef.current = resting
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const viewport = canvas?.parentElement?.parentElement
    if (!enabled || !canvas || !viewport) {
      return
    }
    const measure = () => {
      if (fill && (restingRef.current || !canvas.style.getPropertyValue('--canvas-card-w'))) {
        fillCards(canvas, { width: viewport.clientWidth, height: viewport.clientHeight })
      }
      setSize((current) =>
        current.width === canvas.offsetWidth && current.height === canvas.offsetHeight
          ? current
          : { width: canvas.offsetWidth, height: canvas.offsetHeight },
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    // Refilling resizes what is observed, so it waits for the next frame rather than run in the callback.
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    })
    observer.observe(canvas)
    observer.observe(viewport)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.style.removeProperty('--canvas-card-w')
      canvas.style.removeProperty('--canvas-fill-w')
    }
  }, [enabled, fill])

  // A docked decision on an upright phone shows its lanes once the sheet has taken its room; when it
  // closes the cards refill the room and the board returns to fit.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const viewport = canvas?.parentElement?.parentElement
    if (!fill || !canvas || !viewport) {
      return
    }
    if (focus === undefined) {
      if (resting) {
        fillCards(canvas, { width: viewport.clientWidth, height: viewport.clientHeight })
        setSize({ width: canvas.offsetWidth, height: canvas.offsetHeight })
      }
      surfaceRef.current?.focus([])
      return
    }
    const show = () => surfaceRef.current?.focus(focusLanes(canvas))
    let frame = requestAnimationFrame(show)
    if (typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(frame)
    }
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(show)
    })
    observer.observe(viewport)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [fill, focus, resting])

  return (
    <PanZoomSurface
      ref={surfaceRef}
      enabled={enabled}
      hideFit={fill && focus !== undefined}
      contentWidth={size.width}
      contentHeight={size.height}
      label="Battlefield view"
    >
      {enabled ? (
        <div
          ref={canvasRef}
          className={styles.laneCanvas}
          data-fill={fill || undefined}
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
