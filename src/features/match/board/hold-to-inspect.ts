import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { PAN_SLOP_PX } from './pan-zoom'

/** How long a finger rests on a card before its preview opens. */
export const HOLD_MS = 350
/** A long press asks for the context menu for a short while after the finger lifts. */
const TOUCH_ECHO_MS = 700

type Hold = { id: number; x: number; y: number; target: Element; timer: number; open: boolean }

/**
 * Inspection by touch. With a mouse, resting the pointer on a card opens its preview and leaving
 * closes it. A finger has no resting state, and browsers replay a tap as a mouse-over with no
 * matching leave, which left the preview stuck over the table. They also replay one whenever the
 * table moves under the spot last tapped, long after the tap, as when a resolving spell lands there.
 * So after a touch no mouse or focus event inspects until a real mouse, pen or key is used again;
 * holding a card does, and lifting the finger closes the preview without also playing the card.
 *
 * A hold is replayed as a mouse-over on the held element, so every hover source on the board
 * (cards, stack entries, plates, prompt faces) inspects the same way it does under a mouse.
 */
export function useHoldToInspect<Card>(onHover: (card: Card | null) => void) {
  const hold = useRef<Hold | null>(null)
  const lastTouch = useRef(Number.NEGATIVE_INFINITY)
  // Compatibility mouse events from a finger come with no pointer events of their own.
  const touchMode = useRef(false)
  const swallowClick = useRef(false)

  const release = useCallback(
    (inspected: boolean) => {
      const current = hold.current
      hold.current = null
      if (!current) {
        return false
      }
      window.clearTimeout(current.timer)
      if (current.open && inspected) {
        onHover(null)
      }
      return current.open
    },
    [onHover],
  )
  useEffect(() => () => void release(false), [release])

  const gatedHover = useCallback(
    (card: Card | null) => {
      if (card && touchMode.current && !hold.current?.open) {
        return
      }
      onHover(card)
    },
    [onHover],
  )

  const handlers = useMemo(
    () => ({
      onPointerDownCapture(event: ReactPointerEvent) {
        touchMode.current = event.pointerType === 'touch'
        if (!touchMode.current) {
          return
        }
        lastTouch.current = performance.now()
        swallowClick.current = false
        // A second finger makes it a pinch: it ends the first finger's hold and starts none.
        if (hold.current) {
          release(true)
          return
        }
        if (!(event.target instanceof Element)) {
          return
        }
        const target = event.target
        const started: Hold = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          target,
          open: false,
          timer: window.setTimeout(() => {
            if (hold.current !== started || !target.isConnected) {
              return
            }
            started.open = true
            lastTouch.current = performance.now()
            target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }))
          }, HOLD_MS),
        }
        hold.current = started
      },
      onPointerMoveCapture(event: ReactPointerEvent) {
        if (event.pointerType !== 'touch') {
          touchMode.current = false
        }
        const current = hold.current
        if (
          current?.id === event.pointerId &&
          Math.hypot(event.clientX - current.x, event.clientY - current.y) >= PAN_SLOP_PX
        ) {
          release(true)
        }
      },
      onPointerUpCapture(event: ReactPointerEvent) {
        if (event.pointerType !== 'touch') {
          return
        }
        lastTouch.current = performance.now()
        if (hold.current?.id === event.pointerId) {
          // Lifting after an inspection is not a tap on the card.
          swallowClick.current = release(true)
        }
      },
      onPointerCancelCapture(event: ReactPointerEvent) {
        if (hold.current?.id === event.pointerId) {
          release(true)
        }
      },
      onClickCapture(event: ReactMouseEvent) {
        if (swallowClick.current) {
          swallowClick.current = false
          event.preventDefault()
          event.stopPropagation()
        }
      },
      onKeyDownCapture() {
        touchMode.current = false
      },
      onContextMenu(event: ReactMouseEvent) {
        // A long press asks for the context menu on Android; the hold already has a meaning here.
        if (performance.now() - lastTouch.current < TOUCH_ECHO_MS + HOLD_MS) {
          event.preventDefault()
        }
      },
    }),
    [release],
  )

  return { onHover: gatedHover, handlers }
}
