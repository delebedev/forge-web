import { type CSSProperties, type ReactNode, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { DeviceProfile } from './device-profiles.mts'
import './device-preview.css'

export function DevicePreview({
  profile,
  view,
  flipped,
  zeroOffset,
  children,
}: {
  profile: DeviceProfile
  view: string
  flipped: boolean
  zeroOffset: boolean
  children: ReactNode
}) {
  const chrome = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const layer = chrome.current
    if (!layer) {
      return
    }
    layer.showPopover()
    // An open modal enters the browser's top layer. Keep system chrome above it.
    const observer = new MutationObserver((records) => {
      if (records.some(({ target }) => target instanceof HTMLDialogElement && target.open)) {
        layer.hidePopover()
        layer.showPopover()
      }
    })
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] })
    return () => observer.disconnect()
  }, [view])

  const { insets, chrome: shape, heightOffset } = profile
  const offset = zeroOffset ? 0 : heightOffset
  const length = (px = 0) => `${px}px`
  const style = {
    '--preview-safe-top': length(insets.top),
    '--preview-safe-right': length(flipped ? insets.left : insets.right),
    '--preview-safe-bottom': length(insets.bottom),
    '--preview-safe-left': length(flipped ? insets.right : insets.left),
    '--preview-dvh': `calc(1dvh - ${length(offset / 100)})`,
    '--preview-offset': length(offset),
    '--device-corner': length(shape?.corner),
    '--device-cutout-width': length(shape?.cutout?.width),
    '--device-cutout-height': length(shape?.cutout?.height),
    '--device-home-width': length(shape?.home?.width),
    '--device-home-height': length(shape?.home?.height),
    '--device-home-gap': length(shape?.homeGap),
    '--device-status': length(shape?.status),
  } as CSSProperties

  return (
    <div style={style} data-device-preview={profile.name}>
      {children}
      {shape &&
        view !== 'unobstructed' &&
        createPortal(
          <div
            ref={chrome}
            popover="manual"
            aria-hidden="true"
            className="device-chrome"
            data-device-view={view}
            data-device-side={flipped ? 'right' : 'left'}
            style={style}
          >
            {shape.corner && <i data-device-corners />}
            {shape.cutout && <i data-device-cutout />}
            {shape.home && <i data-device-home />}
            {shape.status && <i data-device-status />}
            {view === 'debug' && <i data-device-safe-rect />}
          </div>,
          document.body,
        )}
    </div>
  )
}

// The board reads the native Home Screen flag when it mounts.
export function simulateInstallation(profile: DeviceProfile | undefined) {
  const before = Object.getOwnPropertyDescriptor(navigator, 'standalone')
  if (!profile?.installed) {
    return
  }
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: true })
  return () => {
    if (before) {
      Object.defineProperty(navigator, 'standalone', before)
    } else {
      Reflect.deleteProperty(navigator, 'standalone')
    }
  }
}
