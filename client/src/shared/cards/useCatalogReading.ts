import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import type { CatalogCard } from './catalog-card-view'

const CROSS_PREVIEW_GAP_MS = 350
export type ReadingAnchor = { card: CatalogCard; row: HTMLElement }

/** Keeps inspection open over the gap between the source and its floating reader. */
export function useCatalogReading() {
  const [pointed, setPointed] = useState<ReadingAnchor | null>(null)
  const region = useRef<HTMLElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const returning = useRef(false)
  const stay = () => clearTimeout(timer.current)
  useEffect(() => () => clearTimeout(timer.current), [])

  function show(card: CatalogCard, row: HTMLElement) {
    stay()
    setPointed({ card, row })
  }

  function hide() {
    stay()
    setPointed(null)
  }

  function leave() {
    stay()
    timer.current = setTimeout(() => {
      if (!region.current?.contains(document.activeElement)) {
        setPointed(null)
      }
    }, CROSS_PREVIEW_GAP_MS)
  }

  function sourceEvents(card: CatalogCard) {
    return {
      onPointerEnter(event: React.PointerEvent<HTMLElement>) {
        if (event.pointerType === 'mouse' && !region.current?.contains(document.activeElement)) {
          show(card, event.currentTarget)
        }
      },
      onPointerLeave: leave,
      onFocus(event: FocusEvent<HTMLElement>) {
        const origin = event.target as HTMLElement
        if (!returning.current && origin.matches(':focus-visible')) {
          show(card, origin)
        }
      },
      onBlur(event: FocusEvent<HTMLElement>) {
        if (!region.current?.contains(event.relatedTarget)) {
          hide()
        }
      },
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.key === 'Escape' && pointed?.card === card) {
          event.stopPropagation()
          hide()
        }
        if (
          pointed?.card === card &&
          region.current &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          (event.key.toLowerCase() === 'i' ||
            (event.key === 'Tab' &&
              !event.shiftKey &&
              region.current.scrollHeight > region.current.clientHeight))
        ) {
          event.preventDefault()
          region.current.focus({ preventScroll: true })
        }
      },
    }
  }

  function previewEvents(source: HTMLElement, dismiss?: () => void) {
    return {
      regionRef: region,
      onPointerEnter: stay,
      onPointerLeave: leave,
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.key !== 'Escape' && event.key !== 'Tab') {
          return
        }
        if (event.key === 'Escape' || event.shiftKey) {
          event.preventDefault()
        }
        event.stopPropagation()
        returning.current = true
        if (source.isConnected) {
          const trigger = source.matches('button,[tabindex]')
            ? source
            : source.querySelector('button')
          if (trigger instanceof HTMLElement) {
            trigger.focus({ preventScroll: true })
          }
        }
        returning.current = false
        hide()
        if (event.key === 'Escape') {
          dismiss?.()
        }
      },
      onBlur(event: FocusEvent<HTMLElement>) {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          hide()
        }
      },
    }
  }

  return { pointed, show, hide, sourceEvents, previewEvents }
}
