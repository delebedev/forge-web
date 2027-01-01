import { localStore } from '@shared/browser-storage'
import { desktopBrowser } from '@engine/worker/browser-runtime'

export function bindBattlefieldZoom(
  game: HTMLElement,
  cancel: () => void,
  draw: () => void,
  signal: AbortSignal,
  phone: MediaQueryList,
  onSettledZoom?: (zoomed: boolean) => void,
) {
  if (game.parentElement?.inert) {
    return
  }
  const field = game.querySelector<HTMLElement>('#field')!
  const table = game.querySelector<HTMLElement>('#table')!
  const button = document.createElement('button')
  button.id = 'magnify'
  button.type = 'button'
  const touch = matchMedia('(pointer: coarse)')
  const mobile = () => !desktopBrowser()
  button.hidden = !mobile()
  button.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6M6.5 10h7M10 6.5v7"/></svg><span>2×</span>'
  const hint = document.createElement('div')
  hint.id = 'pinch-tip'
  hint.setAttribute('role', 'status')
  hint.hidden = true
  const rotate = document.createElement('button')
  rotate.type = 'button'
  rotate.id = 'rotate-table'
  rotate.textContent = 'Turn sideways for more room · Dismiss'
  const dismissed = 'forge-web.rotate-dismissed'
  rotate.onclick = () => {
    localStore.setItem(dismissed, 'true')
    rotate.remove()
  }
  let timer = 0
  function teach() {
    clearTimeout(timer)
    hint.hidden = false
    hint.innerHTML =
      '<svg viewBox="0 0 64 38" aria-hidden="true"><g><path d="M25 23 9 33m0-10v10h10"/><circle cx="25" cy="23" r="3"/></g><g><path d="m39 15 16-10m-10 0h10v10"/><circle cx="39" cy="15" r="3"/></g></svg><span>Pinch to zoom</span>'
    timer = window.setTimeout(() => {
      hint.hidden = true
    }, 2200)
  }
  button.setAttribute('aria-label', 'Zoom battlefield')
  function placeButton() {
    // The tablet HUD is inside the zoom clip, but the button sits in the outer rail.
    const host = phone.matches ? game.querySelector('#near-hud')! : game.parentElement!
    host.append(button)
  }
  placeButton()
  phone.addEventListener('change', placeButton, { signal })
  game.parentElement!.append(hint)
  if (mobile() && !localStore.getItem(dismissed)) {
    game.parentElement!.append(rotate)
  }
  const stack = game.querySelector<HTMLElement>('#stack')!
  const anchor = stack.nextSibling
  let scale = 1,
    x = 0,
    y = 0,
    frame = 0
  const pointers = new Map<number, PointerEvent>()
  let pinching = false
  function apply() {
    const r = table.getBoundingClientRect()
    x = Math.min(0, Math.max(r.width * (1 - scale), x))
    y = Math.min(0, Math.max(r.height * (1 - scale), y))
    game.dataset['zoom'] = String(scale)
    game.toggleAttribute('data-magnified', scale > 1)
    // Keep spells outside the battlefield transform and its clip.
    if (scale > 1 && stack.parentElement === field) {
      game.append(stack)
    } else if (scale === 1 && stack.parentElement === game) {
      field.insertBefore(stack, anchor)
    }
    field.style.transformOrigin = '0 0'
    field.style.transform = scale > 1 ? `translate(${x}px,${y}px) scale(${scale})` : ''
    button.querySelector('span')!.textContent = scale > 1 ? '1×' : '2×'
    button
      .querySelector('path')!
      .setAttribute('d', 'm15 15 6 6M6.5 10h7' + (scale > 1 ? '' : 'M10 6.5v7'))
    button.setAttribute('aria-label', scale > 1 ? 'Reset battlefield zoom' : 'Zoom battlefield')
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0
        draw()
      })
    }
  }
  touch.addEventListener(
    'change',
    () => {
      button.hidden = !mobile()
      if (button.hidden) {
        scale = 1
        hint.hidden = true
        apply()
        onSettledZoom?.(false)
      }
    },
    { signal },
  )
  button.onclick = () => {
    if (scale === 1) {
      teach()
    } else {
      hint.hidden = true
    }
    cancel()
    scale = scale > 1 ? 1 : 2
    x = (-table.clientWidth * (scale - 1)) / 2
    // At 2× keep the near row's power and toughness just above the hand.
    const row = field.querySelector<HTMLElement>('#blockers')!
    const tableBox = table.getBoundingClientRect()
    y =
      scale === 1
        ? 0
        : Math.min(
            -table.clientHeight / 2,
            tableBox.height - scale * (row.getBoundingClientRect().bottom - tableBox.top) - 2,
          )
    apply()
    onSettledZoom?.(scale > 1)
  }
  const opts = { capture: true, signal }
  function measure() {
    const [a, b] = [...pointers.values()]
    return {
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
      d: Math.max(5, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    }
  }
  game.addEventListener(
    'pointerdown',
    (e) => {
      if (
        button.hidden ||
        e.pointerType !== 'touch' ||
        !(e.target as Element).closest('#table') ||
        pointers.size >= 2
      ) {
        return
      }
      pointers.set(e.pointerId, e)
      if (pointers.size === 2) {
        cancel()
        hint.hidden = true
        pinching = true
        for (const id of pointers.keys()) {
          game.setPointerCapture(id)
        }
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    },
    opts,
  )
  game.addEventListener(
    'pointermove',
    (e) => {
      if (!pointers.has(e.pointerId)) {
        return
      }
      if (!pinching || pointers.size < 2) {
        pointers.set(e.pointerId, e)
        return
      }
      const before = measure()
      pointers.set(e.pointerId, e)
      const after = measure(),
        r = table.getBoundingClientRect()
      const next = Math.max(1, Math.min(3, (scale * after.d) / before.d))
      x = after.x - r.left - ((before.x - r.left - x) * next) / scale
      y = after.y - r.top - ((before.y - r.top - y) * next) / scale
      scale = next
      apply()
      e.stopImmediatePropagation()
    },
    opts,
  )
  function end(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) {
      return
    }
    if (pinching) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    if (pinching && scale > 1 && scale < 1.015) {
      scale = 1
      apply()
    }
    if (!pointers.size) {
      if (pinching) {
        onSettledZoom?.(scale > 1)
      }
      pinching = false
    }
  }
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, end, opts)
  }
  window.addEventListener(
    'resize',
    () => {
      if (scale > 1) {
        apply()
      }
    },
    { signal },
  )
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    onSettledZoom?.(false)
    rotate.remove()
    hint.remove()
    button.remove()
  })
}

export function clipBattlefield(game: HTMLElement, canvas: HTMLCanvasElement, box: DOMRect) {
  if (game.hasAttribute('data-magnified')) {
    const table = game.querySelector<HTMLElement>('#table')!
    const clip = table.getBoundingClientRect()
    const hand = Array.from(game.querySelectorAll<HTMLElement>('#hand [data-id]'))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.height > 0)
    const zoomBottom = hand.length
      ? Math.max(clip.bottom, Math.min(...hand.map((r) => r.top)) - 5)
      : clip.bottom
    canvas.style.clipPath = `inset(${clip.top - box.top}px ${box.right - clip.right}px ${box.bottom - zoomBottom}px ${clip.left - box.left}px)`
    table.style.setProperty('--zoom-extra', zoomBottom - clip.bottom + 'px')
    return { left: clip.left, right: clip.right, top: clip.top, bottom: zoomBottom }
  }

  if (canvas.style.clipPath) {
    canvas.style.clipPath = ''
  }
  return undefined
}
