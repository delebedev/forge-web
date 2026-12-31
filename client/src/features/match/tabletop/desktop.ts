import type { Card } from './cards'
import type { Scene } from './projection'
import { sourceNotes } from './reader'
import { combatSummary } from './combat-summary'
import type { ById } from './dom'
import { ActionType, GameObjectType } from '@engine/generated/gre'
import type { mountInspection } from './engine'

const PIECE =
  '[data-id],[data-stack-id],[data-card-id],[data-zone-pile],.seat-info [data-instance-id]'

/** One click turns the card up and pays, and its hidden face cannot print that cost. */
function turnUpOffers(scene: Scene, card: Card) {
  return scene.readOnly
    ? []
    : scene.actions
        .filter((o) => o.id === card.id && o.actionType === ActionType.SpecialTurnFaceUp)
        .map((o) => o.action.label)
}

export function desktop(
  byId: ById,
  wide: MediaQueryList,
  lookup: (id: number) => Card | undefined,
  render: (host: HTMLElement) => ReturnType<typeof mountInspection>,
  open: (card: Card) => void,
  blocked: () => boolean,
  signal: AbortSignal,
  replay: () => void,
  preview: (card?: Card, lift?: boolean) => void,
  canLift: () => boolean,
  historyAction: () => ((turn: number, id: number, stateId: number) => void) | undefined,
) {
  const game = byId('game')
  const plays = byId('plays')
  const lines = byId('play-lines')
  const historyButton = byId('play-history')
  let renderedEntries: string | undefined
  function expandHistory(expanded: boolean) {
    historyButton.setAttribute('aria-expanded', String(expanded))
    plays.toggleAttribute('data-expanded', expanded)
    renderPlays(view)
  }
  historyButton.onclick = () => expandHistory(!plays.hasAttribute('data-expanded'))
  plays.onkeydown = (event) => {
    if (event.key === 'Escape' && plays.hasAttribute('data-expanded')) {
      event.stopPropagation()
      expandHistory(false)
      historyButton.focus()
    }
  }
  function renderPlays(scene: Scene) {
    const combat = combatSummary(scene)
    const expanded = plays.hasAttribute('data-expanded')
    const events = scene.history ?? []
    const interactive = !!historyAction()
    const history = expanded ? events : events.slice(interactive ? -3 : -2)
    const key = combat.length
      ? combat.join('/')
      : String(interactive) +
        expanded +
        '/' +
        history.map((h) => h.turn + ' ' + h.id + ' ' + h.text).join('/')
    if (renderedEntries === key) {
      return
    }
    renderedEntries = key
    plays.toggleAttribute('data-combat', combat.length > 0)
    plays.setAttribute('aria-label', combat.length ? 'Combat assignments' : 'Recent plays')
    const offset = lines.scrollTop
    const height = lines.scrollHeight
    lines.replaceChildren()
    for (const text of combat) {
      const row = document.createElement('p')
      row.textContent = text
      lines.append(row)
    }
    if (combat.length) {
      return
    }
    const group = document.createElement('div')
    if (interactive) {
      historyButton.lastChild!.textContent = ' History'
    }
    let turn: number | undefined
    for (const entry of history) {
      if (entry.turn !== turn) {
        turn = entry.turn
        const label = document.createElement('div')
        label.textContent = turn ? 'Turn ' + turn : 'Opening hand'
        group.append(label)
      }
      const line = document.createElement('p')
      const stateId = entry.stateId
      if (interactive && entry.turn && stateId !== undefined) {
        const jump = document.createElement('button')
        jump.type = 'button'
        jump.textContent = entry.text
        jump.title = 'Inspect this moment'
        jump.onclick = () => historyAction()?.(entry.turn, entry.id, stateId)
        line.append(jump)
      } else {
        line.textContent = entry.text
      }
      group.append(line)
    }
    if (history.length) {
      lines.append(group)
    }
    lines.scrollTop = expanded && offset < 0 ? offset + height - lines.scrollHeight : 0
  }
  const lens = byId('lens')
  const effects = byId('lens-effects')
  const beside = () => game.querySelector<HTMLDialogElement>('.casting[data-beside][open]')
  const reading = () => lens.querySelector<HTMLElement>('[data-card-inspection]')
  function scrollAreas(panel: HTMLElement, event?: WheelEvent) {
    const rules = panel.querySelectorAll<HTMLElement>('[data-card-rules]')
    const help = panel.querySelector<HTMLElement>('[data-mechanic-help]')
    const areas = event && help && inside(event, help) ? [panel, ...rules] : [...rules, panel]
    return areas.filter(
      (area): area is HTMLElement => !!area && area.scrollHeight > area.clientHeight,
    )
  }

  // Keep one named focus target. Pass any movement left at an edge to the next area.
  function scrollReading(panel: HTMLElement, delta: number, event?: WheelEvent) {
    const areas = scrollAreas(panel, event)
    for (const area of areas) {
      const before = area.scrollTop
      area.scrollTop += delta
      delta -= area.scrollTop - before
      if (Math.abs(delta) < 1) {
        break
      }
    }
    return areas.length > 0
  }

  function scrollPanel(event: MouseEvent) {
    const panel = reading()
    if (!panel || panel.clientWidth === 0) {
      return
    }
    if (inside(event, panel)) {
      return panel
    }
    if (!(event instanceof WheelEvent)) {
      return
    }
    // A hovered card may be far from its preview. Keep the pointer on the source.
    const source = (event.target as Element).closest<HTMLElement>(PIECE)
    return source && cardAt(source)?.id === previous?.id ? panel : undefined
  }
  let view: Scene, previous: Card | undefined
  let inspection: ReturnType<typeof mountInspection> | undefined
  let leavePreview: ReturnType<typeof setTimeout> | undefined
  let helpSource: HTMLElement | undefined
  let lifted = false
  let inspectedPile: string | undefined
  function clear() {
    clearTimeout(leavePreview)
    delete byId('preview').dataset['emblem']
    byId('preview').setAttribute('aria-hidden', 'true')
    inspection?.unmount()
    effects.replaceChildren()
    inspection = undefined
    previous = undefined
    helpSource = undefined
    lifted = false
    inspectedPile = undefined
    preview()
  }
  function show(card?: Card, lift = false, pile?: string) {
    if (card === previous && lift === lifted && pile === inspectedPile) {
      return
    }
    if (!card) {
      clear()
      return
    }
    if (lift) {
      if (!lifted) {
        clear()
      }
      lifted = true
      previous = card
      preview(card, true)
      return
    }
    if (lifted || card.id !== previous?.id) {
      clear()
      if (card.view.objectType === GameObjectType.Emblem) {
        byId('preview').dataset['emblem'] = ''
      }
      byId('preview').removeAttribute('aria-hidden')
      const face = document.createElement('div')
      lens.replaceChildren(face)
      inspection = render(face)
    }
    previous = card
    inspectedPile = pile
    preview(
      card.payment?.length || view.stack.some((entry) => entry.ability && entry.source === card)
        ? card
        : undefined,
    )
    effects.replaceChildren(...sourceNotes(card, view, true))
    inspection?.show(card, turnUpOffers(view, card))
  }
  function cardAt(el: HTMLElement) {
    if (el.dataset['pile']) {
      return view.piles.find((p) => p.key === el.dataset['pile'])?.top
    }
    const id = Number(el.dataset['id'] ?? el.dataset['cardId'] ?? el.dataset['instanceId'])
    const spell = Number(el.dataset['stackId'])
    return view.stack.find((s) => s.id === spell)?.source ?? lookup(id)
  }
  function inside(event: MouseEvent, panel: HTMLElement) {
    const box = panel.getBoundingClientRect()
    return (
      event.clientX >= box.left &&
      event.clientX < box.right &&
      event.clientY >= box.top &&
      event.clientY < box.bottom
    )
  }
  function inspect(e: Event) {
    if (
      !wide.matches ||
      !view ||
      game.inert ||
      view.phase === 'bottom' ||
      view.phase === 'mulligan'
    ) {
      return
    }
    if (e instanceof PointerEvent && (e.pointerType === 'touch' || e.buttons)) {
      return
    }
    if (e instanceof PointerEvent && lens.contains(document.activeElement)) {
      return
    }
    clearTimeout(leavePreview)
    if (e instanceof MouseEvent && scrollPanel(e)) {
      return
    }
    const el = (e.target as HTMLElement).closest<HTMLElement>(PIECE)
    if (lifted && e instanceof PointerEvent && el?.dataset['piece'] !== 'hand') {
      // Keep the card under the pointer on the way up. Across the fan the
      // original slots win, including the narrow strip of the next card.
      const face = game.querySelector<HTMLElement>('.printed-hand-face[data-lifted]')
      if (face && inside(e, face) && !(e.target as Element).closest('button:not([data-id])')) {
        return
      }
    }
    if (!el) {
      if (!(e.target as Element).closest('#preview,#answers [data-instance-id]')) {
        if (lifted || e.type === 'focusin') {
          show()
        } else if (previous) {
          // Leave time to move from the card to its scrollable callout.
          leavePreview = setTimeout(() => show(), 350)
        }
      }
      return
    }
    // Hover lifts a playable hand. Read-only boards and keyboard focus keep inspection.
    const fan = !view.readOnly && el.dataset['piece'] === 'hand' && canLift() && !beside()
    if (fan && e.type === 'focusin' && !el.matches(':focus-visible')) {
      return
    }
    show(cardAt(el), fan && e instanceof PointerEvent, el.dataset['pile'])
  }
  // Tab moves between controls. Arrows browse the focused row without
  // making a play. Leave Space and Enter on buttons to native activation.
  document.addEventListener(
    'keydown',
    (e) => {
      const choice = beside()
      if (
        !wide.matches ||
        !view ||
        game.inert ||
        (!choice && (blocked() || view.choice)) ||
        e.defaultPrevented ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        document.querySelector(
          'dialog[open]:not([data-beside]), [aria-label="Board options"][aria-expanded="true"], [role="dialog"][aria-label="Game log"]',
        ) ||
        (view.busy && !view.readOnly) ||
        ['done', 'bottom', 'mulligan', 'loading', 'error'].includes(view.phase)
      ) {
        return
      }
      const focus = e.target as HTMLElement
      if (lens.contains(focus)) {
        const steps: Record<string, number> = {
          ArrowDown: 40,
          ArrowUp: -40,
          PageDown: focus.clientHeight,
          PageUp: -focus.clientHeight,
          Home: -Number.MAX_SAFE_INTEGER,
          End: Number.MAX_SAFE_INTEGER,
          ' ': (e.shiftKey ? -1 : 1) * focus.clientHeight,
        }
        const step = steps[e.key]
        if (step && scrollReading(focus, step)) {
          e.preventDefault()
        }
        if ((e.key === 'Escape' || e.key === 'Tab') && helpSource?.isConnected) {
          if (e.key === 'Escape' || e.shiftKey) {
            e.preventDefault()
          }
          // For forward Tab, native traversal resumes from the inspected card.
          helpSource.focus({ preventScroll: true })
        }
        return
      }
      if (!game.contains(focus) && (view.readOnly || focus !== document.body)) {
        return
      }
      if (choice) {
        // While comparing options only inspection shortcuts are live.
        if (choice.contains(focus)) {
          return
        }
        if (e.key === 'Escape' && !e.repeat) {
          e.preventDefault()
          choice.querySelector<HTMLElement>('button:enabled')?.focus()
          return
        }
        if (!['Tab', 'ArrowLeft', 'ArrowRight', 'i', 'I'].includes(e.key)) {
          return
        }
      }
      if (focus.closest('input,textarea,select,[contenteditable]')) {
        return
      }
      if (e.key === 'Tab' && !e.shiftKey && view.phase === 'target' && focus.id === 'headline') {
        const first = game.querySelector<HTMLElement>('.possible:enabled')
        if (first) {
          e.preventDefault()
          first.focus()
        }
        return
      }
      if (e.key === 'Tab' && !e.shiftKey && view.phase !== 'target' && previous) {
        const piece = focus.closest<HTMLElement>(PIECE)
        const panel = reading()
        if (piece && cardAt(piece)?.id === previous.id && panel && scrollAreas(panel).length) {
          e.preventDefault()
          helpSource = focus
          panel.focus({ preventScroll: true })
          return
        }
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const here = focus.closest<HTMLElement>(
          '[data-piece],[data-stack-id],.effect-pins button,[data-zone-pile]',
        )
        const row = here?.closest('#hand') ?? here?.parentElement ?? byId('hand')
        const cards = Array.from(
          row.querySelectorAll<HTMLButtonElement>(
            'button:is([data-piece],[data-stack-id],.effect-pins button,[data-zone-pile]):enabled',
          ),
        )
        if (!cards.length) {
          return
        }
        e.preventDefault()
        const i = here ? cards.findIndex((el) => el === here) : e.key === 'ArrowRight' ? -1 : 0
        cards[(i + (e.key === 'ArrowRight' ? 1 : -1) + cards.length) % cards.length].focus()
        return
      }
      if (e.repeat) {
        return
      }
      const key = e.key.toLowerCase()
      if (key === 'i' && previous) {
        e.preventDefault()
        open(previous)
        return
      }
      if (key === 'r') {
        e.preventDefault()
        replay()
        return
      }
      if (focus.closest('button,a,summary,[role=button]') && key !== 'z') {
        return
      }
      if (key === 'z' && e.shiftKey && view.seats.length) {
        const field =
          focus.closest('.opponent-field') ??
          game.querySelector('.opponent-field[data-active]') ??
          game.querySelector('.opponent-field:not([data-eliminated])')
        const zones = field?.querySelector<HTMLButtonElement>('button.zones')
        if (zones) {
          e.preventDefault()
          zones.click()
        }
        return
      }
      const id =
        key === 'z'
          ? e.shiftKey
            ? 'enemy-zones'
            : 'own-zones'
          : key === ' ' && view.phase === 'priority'
            ? 'confirm'
            : key === 'e' && view.phase === 'priority'
              ? 'end-turn'
              : undefined
      if (!id) {
        return
      }
      const control = byId(id)
      if (control.hidden || control.matches(':disabled')) {
        return
      }
      e.preventDefault()
      control.click()
    },
    { signal },
  )
  // A replay can restore a card beneath a stationary pointer. Refresh
  // that hover unless the keyboard is inspecting a piece on the table.
  game.addEventListener('pointerover', (event) => {
    if (!game.contains(document.activeElement)) {
      inspect(event)
    }
  })
  game.addEventListener('pointermove', inspect)
  game.addEventListener('pointerleave', (e) => {
    // Touch leaves on release. Keep a tapped card beside the pending choice.
    if (!lens.contains(document.activeElement) && (e.pointerType !== 'touch' || !beside())) {
      show()
    }
  })
  // The help overlaps tabletop cards. Forward the wheel while clicks still reach those cards.
  game.addEventListener(
    'wheel',
    (e) => {
      const panel = scrollPanel(e)
      if (!previous || !panel || e.ctrlKey) {
        return
      }
      clearTimeout(leavePreview)
      const step =
        e.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? panel.clientHeight
          : e.deltaMode === WheelEvent.DOM_DELTA_LINE
            ? 16
            : 1
      if (scrollReading(panel, e.deltaY * step, e)) {
        e.preventDefault()
      }
    },
    { passive: false, signal },
  )
  game.addEventListener('focusout', (e) => {
    if (!game.contains(e.relatedTarget as Node | null)) {
      show()
    }
  })
  game.addEventListener('focusin', (event) => {
    const item = event.target
    // Native focus can leave just the edge of a tile visible.
    if (item instanceof HTMLElement && item.matches('[data-scroll] > :focus-visible')) {
      item.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    inspect(event)
  })
  return {
    clear,
    /** Read the card at a point of a table whose controls are off: no pointer event reaches its cards. */
    readAt(x: number, y: number) {
      if (!wide.matches || !view) {
        return
      }
      const el = Array.from(game.querySelectorAll<HTMLElement>(PIECE))
        .reverse()
        .find((piece) => {
          const box = piece.getBoundingClientRect()
          return x >= box.left && x < box.right && y >= box.top && y < box.bottom
        })
      show(el && cardAt(el), false, el?.dataset['pile'])
    },
    preview: show,
    readBeside(card: Card) {
      if (!wide.matches || !beside()) {
        return false
      }
      clearTimeout(leavePreview)
      show(card)
      return true
    },
    update(s: Scene) {
      view = s
      if (!wide.matches || s.phase === 'mulligan' || s.phase === 'bottom') {
        lines.replaceChildren()
        renderedEntries = undefined
        return clear()
      }
      renderPlays(s)
      if (inspectedPile) {
        // Follow the pile rather than a card that moved or became private.
        return show(s.piles.find((p) => p.key === inspectedPile)?.top, false, inspectedPile)
      }
      const id = previous?.id
      if (id != null) {
        const card = lookup(id) ?? s.stack.find((item) => item.source.id === id)?.source
        if (lifted && !s.hand.some((c) => c.id === id) && !s.outside.some((c) => c.id === id)) {
          clear()
        } else {
          show(card, lifted)
        }
      }
    },
  }
}
