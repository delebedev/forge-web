import type { MouseEventHandler, ReactNode } from 'react'
import { cx } from '../shared/react/cx'

/** Shared geometry also renders without the router in the static 404 document. */
export function SiteHeader({
  children,
  className,
  onNavigate,
}: {
  children: ReactNode
  className?: string
  onNavigate?: MouseEventHandler<HTMLAnchorElement>
}) {
  return (
    <header className={cx('site-header', className)}>
      <a className="site-brand" href="/" onClick={onNavigate} aria-label="Forge Web home">
        <img src="/forge.svg" alt="" width="24" height="28" />
        <span>
          Forge <span className="site-brand-web">Web</span>
        </span>
      </a>
      {children}
    </header>
  )
}
