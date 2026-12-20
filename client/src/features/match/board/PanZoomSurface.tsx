import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react'
import {
  IDLE_GESTURE,
  PAN_ZOOM_CHANGE_EVENT,
  clampTransform,
  fitTransform,
  focusBox,
  isZoomedIn,
  reduceGesture,
  refit,
  revealBox,
  zoomAbout,
  type GestureEvent,
  type Point,
  type Size,
  type Transform,
} from './pan-zoom'
import styles from './PanZoomSurface.module.css'

export type PanZoomHandle = {
  /** Pans, and zooms out if needed, the minimum to show the element whole. */
  reveal: (element: Element) => void
  /** Centres the elements together at up to natural size; none returns to fit. */
  focus: (elements: Element[]) => void
}

/** A press that starts on one of these is aimed at the content, not the surface. */
const CONTENT_TARGET =
  'button, a[href], input, select, textarea, summary, [role="button"], [tabindex], [data-card], [data-instance-id]'
const KEY_ZOOM_STEP = 1.25
/** `WheelEvent.DOM_DELTA_LINE` deltas count lines; a line is about this many pixels. */
const WHEEL_LINE_PX = 16
const IDENTITY: Transform = { scale: 1, x: 0, y: 0 }
const NO_SIZE: Size = { width: 0, height: 0 }

/**
 * A fixed-size content canvas scaled to fit its parent, which the player can
 * pinch, drag, double-tap, ctrl+wheel and zoom from the keyboard. A tap that
 * moves less than the pan slop still clicks the element under it.
 *
 * With `enabled` false it renders its children as they are, with no wrapper.
 */
export function PanZoomSurface({
  contentWidth,
  contentHeight,
  enabled,
  hideFit = false,
  label,
  children,
  ref,
}: {
  contentWidth: number
  contentHeight: number
  enabled: boolean
  /** Hides the Fit board button while a view the board chose, not the player, is showing. */
  hideFit?: boolean
  /** Accessible name of the surface, which takes focus for keyboard zoom. */
  label: string
  children: ReactNode
  ref?: Ref<PanZoomHandle>
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  // Native listeners and back-to-back pointer events read these, not render state.
  const transformRef = useRef(IDENTITY)
  const sizeRef = useRef(NO_SIZE)
  const contentSizeRef = useRef<Size>({ width: contentWidth, height: contentHeight })
  const gestureRef = useRef(IDLE_GESTURE)
  const suppressClickRef = useRef(false)
  const [transform, setTransform] = useState(IDENTITY)
  const [size, setSize] = useState(NO_SIZE)
  const [animated, setAnimated] = useState(false)
  const [gesturing, setGesturing] = useState(false)

  const commit = useCallback((next: Transform, animate: boolean) => {
    const current = transformRef.current
    if (next.scale === current.scale && next.x === current.x && next.y === current.y) {
      return
    }
    transformRef.current = next
    setAnimated(animate)
    setTransform(next)
  }, [])

  const fit = useCallback(() => {
    commit(fitTransform(sizeRef.current, contentSizeRef.current), true)
  }, [commit])

  // A content element's box in content coordinates, read at the painted scale, which differs
  // from the target during a transition.
  const boxOf = useCallback((elements: Element[]) => {
    const content = contentRef.current
    const inside = elements.filter((element) => content?.contains(element) && element !== content)
    if (!content || inside.length === 0) {
      return null
    }
    const outer = content.getBoundingClientRect()
    const painted = outer.width / contentSizeRef.current.width || transformRef.current.scale
    const rects = inside.map((element) => element.getBoundingClientRect())
    const left = Math.min(...rects.map((rect) => rect.left))
    const top = Math.min(...rects.map((rect) => rect.top))
    return {
      x: (left - outer.left) / painted,
      y: (top - outer.top) / painted,
      width: (Math.max(...rects.map((rect) => rect.right)) - left) / painted,
      height: (Math.max(...rects.map((rect) => rect.bottom)) - top) / painted,
    }
  }, [])

  const reveal = useCallback(
    (element: Element) => {
      const box = boxOf([element])
      if (box) {
        commit(revealBox(transformRef.current, box, sizeRef.current, contentSizeRef.current), true)
      }
    },
    [boxOf, commit],
  )

  const focus = useCallback(
    (elements: Element[]) => {
      const box = boxOf(elements)
      commit(
        box
          ? focusBox(box, sizeRef.current, contentSizeRef.current)
          : fitTransform(sizeRef.current, contentSizeRef.current),
        true,
      )
    },
    [boxOf, commit],
  )

  useImperativeHandle(ref, () => ({ reveal, focus }), [reveal, focus])

  const feed = useCallback(
    (event: GestureEvent) => {
      const out = reduceGesture(
        gestureRef.current,
        transformRef.current,
        event,
        sizeRef.current,
        contentSizeRef.current,
      )
      gestureRef.current = out.state
      for (const id of out.capture) {
        try {
          viewportRef.current?.setPointerCapture(id)
        } catch {
          // The pointer is already gone; its release ends the gesture anyway.
        }
      }
      if (out.suppressClick) {
        suppressClickRef.current = true
      }
      setGesturing(out.dragging)
      // Only a release changes the view in one step (double tap); follow everything else live.
      commit(out.transform, event.type === 'up')
      return out
    },
    [commit],
  )

  // Size: fit on first measure, then keep the focal point across resizes.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!enabled || !viewport) {
      sizeRef.current = NO_SIZE
      return
    }
    const measure = (next: Size) => {
      const previous = sizeRef.current
      if (next.width === previous.width && next.height === previous.height) {
        return
      }
      sizeRef.current = next
      setSize(next)
      commit(refit(transformRef.current, previous, next, contentSizeRef.current), false)
    }
    measure({ width: viewport.clientWidth, height: viewport.clientHeight })
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(() =>
      measure({ width: viewport.clientWidth, height: viewport.clientHeight }),
    )
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [enabled, commit])

  // Content size: stay at fit if there, otherwise keep the view and re-clamp.
  useLayoutEffect(() => {
    const previous = contentSizeRef.current
    const next = { width: contentWidth, height: contentHeight }
    contentSizeRef.current = next
    if (sizeRef.current.width === 0) {
      return
    }
    commit(
      isZoomedIn(transformRef.current, sizeRef.current, previous)
        ? clampTransform(transformRef.current, sizeRef.current, next)
        : fitTransform(sizeRef.current, next),
      false,
    )
  }, [contentWidth, contentHeight, commit])

  // Tell measuring layers once the new transform is in the DOM, and again when a transition settles.
  useLayoutEffect(() => {
    viewportRef.current?.dispatchEvent(new Event(PAN_ZOOM_CHANGE_EVENT, { bubbles: true }))
  }, [transform])

  // Wheel needs a non-passive listener to stop page zoom and scroll; the click
  // after a drag is swallowed before it reaches the content.
  useEffect(() => {
    const viewport = viewportRef.current
    if (!enabled || !viewport) {
      return
    }
    const onWheel = (event: WheelEvent) => {
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_PX : 1
      const at = localPoint(viewport, event)
      const out = feed({
        type: 'wheel',
        ...at,
        dx: event.deltaX * unit,
        dy: event.deltaY * unit,
        ctrl: event.ctrlKey,
      })
      if (out.handled) {
        event.preventDefault()
      }
    }
    const onClick = (event: MouseEvent) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false
        event.preventDefault()
        event.stopPropagation()
      }
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    viewport.addEventListener('click', onClick, true)
    return () => {
      viewport.removeEventListener('wheel', onWheel)
      viewport.removeEventListener('click', onClick, true)
    }
  }, [enabled, feed])

  if (!enabled) {
    return <>{children}</>
  }

  const pointer = (event: PointerEvent<HTMLDivElement>) => ({
    id: event.pointerId,
    ...localPoint(event.currentTarget, event),
  })
  const zoomed = isZoomedIn(transform, size, { width: contentWidth, height: contentHeight })
  const contentStyle = {
    width: contentWidth,
    height: contentHeight,
    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
  } satisfies CSSProperties

  return (
    <div
      ref={viewportRef}
      className={styles.viewport}
      role="group"
      aria-label={label}
      aria-keyshortcuts="+ - 0"
      tabIndex={0}
      data-zoomed={zoomed}
      onPointerDown={(event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) {
          return
        }
        suppressClickRef.current = false
        feed({ type: 'down', ...pointer(event) })
      }}
      onPointerMove={(event) => feed({ type: 'move', ...pointer(event) })}
      onPointerUp={(event) =>
        feed({
          type: 'up',
          ...pointer(event),
          time: event.timeStamp,
          background: isBackground(event.currentTarget, event.target),
        })
      }
      onPointerCancel={(event) => feed({ type: 'cancel', id: event.pointerId })}
      onFocus={(event) => {
        // Focus that follows a press is under the finger already; keyboard focus is revealed.
        if (Object.keys(gestureRef.current.pointers).length === 0) {
          reveal(event.target)
        }
      }}
      onKeyDown={(event) => onZoomKey(event)}
    >
      <div
        ref={contentRef}
        className={styles.content}
        style={contentStyle}
        data-pan-zoom-content=""
        data-animated={animated && !gesturing}
        data-gesture={gesturing}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget) {
            event.currentTarget.dispatchEvent(new Event(PAN_ZOOM_CHANGE_EVENT, { bubbles: true }))
          }
        }}
      >
        {children}
      </div>
      {zoomed && !hideFit && (
        <button
          type="button"
          className={styles.fitButton}
          onClick={() => {
            fit()
            viewportRef.current?.focus()
          }}
        >
          Fit board
        </button>
      )}
    </div>
  )

  function onZoomKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) {
      return
    }
    const t = transformRef.current
    const centre: Point = { x: sizeRef.current.width / 2, y: sizeRef.current.height / 2 }
    const zoomTo = (scale: number) =>
      zoomAbout(t, scale, centre, sizeRef.current, contentSizeRef.current)
    const next =
      event.key === '+' || event.key === '='
        ? zoomTo(t.scale * KEY_ZOOM_STEP)
        : event.key === '-' || event.key === '_'
          ? zoomTo(t.scale / KEY_ZOOM_STEP)
          : event.key === '0'
            ? fitTransform(sizeRef.current, contentSizeRef.current)
            : null
    if (next) {
      event.preventDefault()
      commit(next, true)
    }
  }
}

function localPoint(element: Element, event: { clientX: number; clientY: number }): Point {
  const rect = element.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function isBackground(surface: Element, target: EventTarget): boolean {
  if (!(target instanceof Element)) {
    return true
  }
  const hit = target.closest(CONTENT_TARGET)
  return hit === null || hit === surface || !surface.contains(hit)
}
