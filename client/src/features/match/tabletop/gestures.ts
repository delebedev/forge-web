import type { World } from './scene'
import type { Scene } from './projection'
import type { createFeedback } from './feedback'
import { type ById } from './dom'

export type Gesture = {
  id: number
  el: HTMLElement
  pointer: number
  startX: number
  startY: number
  x: number
  y: number
  spell?: 'inspect' | 'target'
  timer?: number
  drag?: boolean
  lift?: boolean
  browsing?: boolean
  committing?: boolean
  blockEdit?: boolean
  ignoreTap?: boolean
  hover?: HTMLElement | null
  hand?: { el: HTMLElement; x: number }[]
  slot: number
  field: DOMRect
}

type Input = {
  readonly world: World | undefined
  readonly scene: Scene
  readonly feedback: Pick<ReturnType<typeof createFeedback>, 'touch' | 'lift' | 'retreat'>
  readonly looking: boolean
  name(id: number): string
  activate(id: number, direct?: boolean): void
  spell(id: number, target: boolean): void
  inspect(id: number): void
  optionsFor(id: number): number[]
  assigned(id: number): boolean
  choose(from: number, to: number | 'opponent'): void
  updateBoard(): void
  drawLinks(pointer?: Gesture): void
}

// Own pointer capture and the lifetime of a single drag. Intent returns
// to the active decision owner by visible identity, never by screen slot.
export function bindGestures(byId: ById, input: Input, signal: AbortSignal) {
  let gesture: Gesture | null = null
  const pendingBlocks = new Map<number | string, { from: number; to: number }>()
  const body = byId('game').parentElement!,
    field = byId('field')
  function releaseGesture() {
    if (!gesture) {
      return
    }
    clearTimeout(gesture.timer)
    gesture.el.classList.remove('pressed')
    gesture.hover?.classList.remove('hovered')
    if (gesture.hand) {
      delete body.dataset['drop']
      byId('drop-guide').hidden = true
    }
    if (gesture.drag || gesture.hand) {
      delete body.dataset['dragging']
      input.world?.move(null)
      input.updateBoard()
      input.drawLinks()
    }
    gesture = null
  }
  function reset() {
    pendingBlocks.clear()
    releaseGesture()
  }

  function disarmTap() {
    if (gesture?.blockEdit) {
      gesture.ignoreTap = true
    } else {
      releaseGesture()
    }
  }

  function flushBlocks() {
    const { busy, readOnly, blockEditKey } = input.scene
    if (readOnly || !blockEditKey || input.looking || game.inert) {
      pendingBlocks.clear()
      return
    }
    if (busy) {
      return
    }
    // The echoed request supplies fresh offers. Keep the intended pair, not
    // the old control or a screen position, and never toggle it off.
    for (const [key, { from, to }] of pendingBlocks) {
      if (gesture?.blockEdit && gesture.id === from) {
        continue
      }
      pendingBlocks.delete(key)
      if (input.optionsFor(from).includes(to)) {
        input.choose(from, to)
        return
      }
    }
  }

  function cancelGesture() {
    if (gesture) {
      releaseGesture()
      flushBlocks()
    }
  }

  // WebKit may retarget the compatibility click to the dialog or command
  // just opened on pointerup. A card gesture already answered that press.
  let cardPress = false
  body.addEventListener(
    'pointerdown',
    () => {
      cardPress = false
    },
    { capture: true, signal },
  )
  body.addEventListener(
    'click',
    (event) => {
      if (cardPress && event.detail) {
        event.preventDefault()
        event.stopPropagation()
        cardPress = false
      }
    },
    { capture: true, signal },
  )

  const game = byId('game')
  function canTargetSpell(id: number) {
    return (
      !input.scene.readOnly &&
      !input.scene.busy &&
      !input.looking &&
      input.scene.targets.includes(id)
    )
  }
  function hit(x: number, y: number, skip?: HTMLElement | null) {
    // Native scrolling can finish before the canvas receives its scroll
    // event. Non-overlapping slots in a scrolling lane follow the browser.
    const slot = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-id]')
    if (body.dataset['deal'] === 'front') {
      return slot?.dataset['piece'] === 'hand' && slot !== skip ? slot : undefined
    }
    if (!skip && !gesture?.drag && slot?.dataset['piece'] !== 'hand') {
      const face = game.querySelector<HTMLElement>('.printed-hand-face[data-lifted]')
      const bounds = face?.getBoundingClientRect()
      if (
        face &&
        bounds &&
        x >= bounds.left &&
        x < bounds.right &&
        y >= bounds.top &&
        y < bounds.bottom
      ) {
        const card = byId('hand').querySelector<HTMLElement>(
          `[data-id="${face.dataset['instanceId']}"]`,
        )
        if (card) {
          return card
        }
      }
    }
    if (
      slot &&
      slot !== skip &&
      (slot.matches('[data-scroll] > :not([data-moving])') ||
        (body.dataset['layout'] === 'table' && slot.dataset['piece'] === 'hand'))
    ) {
      return slot
    }
    if (!input.world) {
      return slot
    }
    // A previewed attachment is drawn above its slot, and the empty slot keeps the pointer.
    return (
      input.world.hit(x, y, skip) ??
      (slot !== skip && slot?.matches('[data-piece=attachment]:not([data-moving])')
        ? slot
        : undefined)
    )
  }

  function playerTargets(id: number) {
    if (input.scene.phase !== 'attack') {
      return []
    }
    const options = input.scene.attackOptions.filter((o) => o.from === id)
    const buttons = input.scene.seats.length
      ? Array.from(game.querySelectorAll<HTMLButtonElement>('button[data-player-seat]'))
      : [byId('opponent')]
    return buttons.filter((button) =>
      options.some(
        (o) =>
          o.to === (input.scene.seats.length ? Number(button.dataset['playerSeat']) : 'opponent'),
      ),
    )
  }

  function combatTarget(p: Gesture, x: number, y: number) {
    for (const player of playerTargets(p.id)) {
      const box = player.getBoundingClientRect()
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
        return player
      }
    }
    const card = hit(x, y, p.el)
    return card && input.optionsFor(p.id).includes(Number(card.dataset['id'])) ? card : null
  }

  function dropBounds() {
    const r = field.getBoundingClientRect()
    if (!game.hasAttribute('data-magnified')) {
      return r
    }
    const table = byId('table').getBoundingClientRect()
    const left = Math.max(r.left, table.left)
    const top = Math.max(r.top, table.top)
    const bottom = Math.min(r.bottom, table.bottom, byId('hand').getBoundingClientRect().top)
    return new DOMRect(left, top, Math.min(r.right, table.right) - left, bottom - top)
  }

  function canDrop(p: Gesture, x: number, y: number) {
    const r = p.field
    return (
      p.lift &&
      x >= r.left &&
      x <= r.right &&
      y >= r.top &&
      y < r.bottom &&
      input.scene.actions.some((offer) => offer.id === p.id)
    )
  }

  function moveInHand(p: Gesture, x: number, y: number) {
    p.x = x
    p.y = y
    // Commit to one card as soon as the thumb starts pulling it up. A diagonal
    // pull from an outside card should never pick up its neighbour on the way.
    const up = p.startY - y
    if (up > 25 || (up > 13 && !p.browsing)) {
      p.lift = true
    }
    if (!p.lift && Math.abs(x - p.startX) > 2 * Math.abs(up)) {
      const next = p.hand!.reduce((best, slot) =>
        Math.abs(x - slot.x) < Math.abs(x - best.x) ? slot : best,
      )
      if (Math.abs(x - next.x) + 4 < Math.abs(x - p.slot)) {
        input.feedback.touch()
        p.browsing = true
        p.el = next.el
        p.slot = next.x
        p.id = Number(next.el.dataset['id'])
      }
    }
    if (p.lift) {
      const ready = canDrop(p, x, y)
      const offers = input.scene.actions.filter((offer) => offer.id === p.id)
      const offer = offers[0]
      const status = ready ? 'ready' : offers.length ? 'back' : 'unavailable'
      if (body.dataset['drop'] !== status) {
        body.dataset['drop'] = status
        const guide = byId('drop-guide')
        const name = input.name(p.id)
        guide.textContent = ready
          ? offers.length > 1 || offer?.handAbility
            ? 'Release to choose an action'
            : 'Release to ' + (offer?.playsCard ? 'play ' : 'use ') + name
          : status === 'back'
            ? 'Release to cancel'
            : 'Can’t play ' + name + ' now'
        guide.hidden = false
      }
    }
    input.world?.move(p)
  }

  game.addEventListener('contextmenu', (event) => event.preventDefault())
  game.addEventListener('pointerdown', (event) => {
    if (!input.scene) {
      return
    }
    if (gesture) {
      cancelGesture()
      return
    }
    const target = event.target as Element
    if (target.closest('#answers,button:not([data-id],[data-stack-id])')) {
      return
    }
    const spell = target.closest<HTMLButtonElement>('[data-stack-id]')
    const el = spell ?? hit(event.clientX, event.clientY)
    if (!el || event.button !== 0 || !event.isPrimary) {
      return
    }
    cardPress = true
    el.setPointerCapture(event.pointerId)
    const id = Number(el.dataset['stackId'] ?? el.dataset['id'])
    gesture = {
      id,
      spell: spell ? (canTargetSpell(id) ? 'target' : 'inspect') : undefined,
      el,
      x: event.clientX,
      y: event.clientY,
      field: dropBounds(),
      slot: 0,
      pointer: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    }
    const current = gesture
    if (input.scene.blockEditKey && input.optionsFor(id).length) {
      current.blockEdit = true
    }
    if (
      input.world &&
      !input.scene.busy &&
      !input.scene.readOnly &&
      input.scene.phase === 'priority' &&
      !input.looking &&
      el.dataset['piece'] === 'hand'
    ) {
      input.feedback.lift()
      current.hand = Array.from(byId('hand').querySelectorAll<HTMLElement>('button'), (el) => {
        const r = el.getBoundingClientRect()
        return { el, x: r.left + r.width / 2 }
      })
      current.slot = current.hand.find((slot) => slot.el === el)!.x
      current.field = dropBounds()
      input.world.move(current)
    } else {
      input.feedback.touch()
    }
    current.timer = window.setTimeout(() => {
      cancelGesture()
      if (current.spell) {
        if (el.isConnected) {
          input.spell(id, false)
        }
      } else {
        input.inspect(id)
      }
    }, 420)
  })
  game.addEventListener('pointermove', (event) => {
    const p = gesture
    if (!p || event.pointerId !== p.pointer) {
      return
    }
    if (!p.drag && Math.hypot(event.clientX - p.startX, event.clientY - p.startY) < 9) {
      return
    }
    clearTimeout(p.timer)
    p.drag = true
    if (p.spell) {
      return
    }
    if (p.hand) {
      return moveInHand(p, event.clientX, event.clientY)
    }
    if (
      input.looking ||
      (input.scene.busy && !p.blockEdit) ||
      input.scene.readOnly ||
      input.assigned(p.id) ||
      (!input.optionsFor(p.id).length && !playerTargets(p.id).length)
    ) {
      return
    }
    p.el.classList.add('pressed')
    p.x = event.clientX
    p.y = event.clientY
    p.hover?.classList.remove('hovered')
    p.hover = combatTarget(p, p.x, p.y)
    p.hover?.classList.add('hovered')
    if (input.world) {
      body.dataset['dragging'] = 'true'
    }
    input.world?.move(p)
    input.drawLinks(p)
  })
  game.addEventListener('pointerup', (event) => {
    const p = gesture
    if (!p || event.pointerId !== p.pointer) {
      return
    }
    if (p.spell) {
      releaseGesture()
      // Stack buttons survive priority changes. Never promote an inspection
      // to a target if an answer becomes available under the player's finger.
      if (
        !p.drag &&
        p.el.isConnected &&
        !p.el.matches(':disabled') &&
        p.el.contains(document.elementFromPoint(event.clientX, event.clientY))
      ) {
        input.spell(p.id, p.spell === 'target' && canTargetSpell(p.id))
      }
      return
    }
    if (p.hand) {
      const play = canDrop(p, event.clientX, event.clientY)
      if (play) {
        p.committing = true
      } else if (p.drag) {
        input.feedback.retreat()
      }
      releaseGesture()
      if (!p.drag || play) {
        input.activate(p.id, play || event.pointerType !== 'touch')
      }
      return
    }
    const dropped = p.drag
      ? combatTarget(p, event.clientX, event.clientY)
      : hit(event.clientX, event.clientY)
    releaseGesture()
    if (!p.drag && !p.ignoreTap && dropped === p.el) {
      input.activate(p.id, event.pointerType !== 'touch')
    } else if (p.drag && dropped && p.hover === dropped) {
      const to =
        !input.scene.seats.length && dropped.id === 'opponent'
          ? 'opponent'
          : Number(dropped.dataset['playerSeat'] ?? dropped.dataset['id'])
      if (p.blockEdit && typeof to === 'number') {
        // Re-aiming a single block replaces the drop that has not been sent yet.
        const key = input.scene.singleBlockers?.includes(p.id) ? p.id : `${p.id}/${to}`
        pendingBlocks.set(key, { from: p.id, to })
      } else {
        input.choose(p.id, to)
      }
    }
    if (p.blockEdit) {
      flushBlocks()
    }
  })
  game.addEventListener('click', (event) => {
    if (event.detail !== 0) {
      return
    }
    const el = (event.target as Element).closest<HTMLElement>('[data-id],[data-stack-id]')
    if (el?.dataset['stackId']) {
      const id = Number(el.dataset['stackId'])
      input.spell(id, canTargetSpell(id))
    } else if (el) {
      input.activate(Number(el.dataset['id']), true)
    }
  })
  game.addEventListener('pointercancel', cancelGesture)
  game.addEventListener('lostpointercapture', cancelGesture)
  window.addEventListener('blur', reset, { signal })
  return {
    release: reset,
    cancelGesture,
    resize(entries?: ResizeObserverEntry[]) {
      // A departing seat resizes the far lanes on every animation frame.
      // Only cancel a press if its own lane or the whole battlefield moved.
      const pressed = gesture?.el
      if (
        pressed &&
        (!entries || entries.some(({ target }) => target === field || target.contains(pressed)))
      ) {
        disarmTap()
      }
    },
    transition(next: Scene) {
      const previous = input.scene
      if (
        !next.blockEditKey ||
        next.blockEditKey !== previous?.blockEditKey ||
        next.readOnly ||
        game.inert
      ) {
        reset()
      } else {
        disarmTap()
      }
    },
    flushBlocks,
    get active() {
      return !!gesture
    },
  }
}
