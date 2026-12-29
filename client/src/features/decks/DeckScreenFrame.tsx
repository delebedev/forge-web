import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '@shared/react/cx'
import { Button } from '@shared/ui/Button'
import styles from './DeckScreen.module.css'

/**
 * Covers the page, which stays as it was underneath. Escape and Back both leave, and focus returns
 * to where it was.
 */
function FullScreen({
  label,
  onBack,
  children,
}: {
  label: string
  onBack: () => void
  children: ReactNode
}) {
  const screen = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // This portal lives outside the shell that Activity hides. Its layout
    // effect follows the editor even when its DOM stays under document.body.
    const overlay = screen.current!
    overlay.style.removeProperty('display')
    const app = document.getElementById('app')
    // A paused table editor can have its own hidden shell in the same document.
    const visible = (selector: string) =>
      Array.from(app?.querySelectorAll(selector) ?? []).find((node) => node.checkVisibility())
    const nav = visible('nav[aria-label="Main navigation"]')
    const page = nav ? visible('main') : app
    const align = () => {
      if (nav && page) {
        overlay.style.top = page.getBoundingClientRect().top + 'px'
      }
    }
    align()
    const resize = new ResizeObserver(align)
    if (nav && page) {
      resize.observe(page)
    }
    const before = document.activeElement as HTMLElement | null
    page?.setAttribute('inert', '')
    overlay.focus()
    return () => {
      overlay.style.display = 'none'
      resize.disconnect()
      page?.removeAttribute('inert')
      before?.focus?.({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      // An open menu or a name being changed takes Escape first.
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role=dialog][data-open], dialog[open]')
      ) {
        onBack()
      }
    }
    function follow(event: MouseEvent) {
      const link =
        event.target instanceof Element && event.target.closest('nav a[aria-current=page]')
      if (
        link &&
        !event.button &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.altKey
      ) {
        event.preventDefault()
        event.stopPropagation()
        onBack()
      }
    }
    document.addEventListener('click', follow, true)
    window.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('click', follow, true)
      window.removeEventListener('keydown', escape)
    }
  }, [onBack])
  return createPortal(
    <div
      ref={screen}
      className={cx('public-theme', styles.screen)}
      data-deck-screen=""
      role="region"
      aria-label={label}
      tabIndex={-1}
    >
      {children}
    </div>,
    document.body,
  )
}

/** What stands above the deck on every state of the screen. */
export function DeckScreenFrame({
  back,
  onBack,
  label,
  title,
  about,
  controls,
  note,
  children,
}: {
  /** Where Back leads. */
  back: string
  onBack: () => void
  label: string
  title: ReactNode
  about?: ReactNode
  controls?: ReactNode
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <FullScreen label={label} onBack={onBack}>
      <header className={styles.header}>
        <Button variant="secondary" size="compact" onClick={onBack}>
          ← {back}
        </Button>
        <div className={styles.title}>
          {title}
          {about && <p>{about}</p>}
        </div>
        {controls}
      </header>
      {note}
      <div className={styles.body}>{children}</div>
    </FullScreen>
  )
}
