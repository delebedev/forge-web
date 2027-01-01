import { useEffect, useLayoutEffect, useRef } from 'react'

export function useReviewNavigation(
  index: number,
  count: number,
  practicing: boolean,
  choose: (index: number) => void,
  close: () => void,
) {
  const list = useRef<HTMLDivElement>(null)
  const focusStep = useRef(true)

  useLayoutEffect(() => {
    if (!list.current) {
      // Focus the selection when the timeline opens or returns from practice.
      focusStep.current = true
      return
    }
    if (focusStep.current) {
      list.current
        .querySelector<HTMLElement>('[aria-current="step"]')
        ?.focus({ preventScroll: true })
      focusStep.current = false
    }
  }, [index, count, practicing])

  useEffect(() => {
    if (practicing) {
      return
    }
    function move(next: number) {
      // Record this before switching turns removes the focused button.
      focusStep.current = !!list.current?.contains(document.activeElement)
      choose(next)
    }
    function navigate(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLInputElement ||
        document.querySelector(
          'dialog[open], :popover-open, [aria-label="Game menu"][aria-expanded="true"], [role="dialog"][data-compact], [role="dialog"][aria-label="Game log"]',
        )
      ) {
        return
      }
      if (event.key === 'Escape') {
        close()
      }
      if (event.key === 'ArrowLeft' && index > 0) {
        move(index - 1)
      }
      if (event.key === 'ArrowRight' && index + 1 < count) {
        move(index + 1)
      }
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  })

  return list
}
