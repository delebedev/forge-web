import type { ById } from './dom'

type Geometry = {
  resize(entries?: ResizeObserverEntry[]): void
  refresh(): void
  updateBoard(): void
  drawLinks(): void
}

/** Track battlefield geometry independently of the timing of game messages. */
export function observeTable(
  byId: ById,
  wide: MediaQueryList,
  signal: AbortSignal,
  view: Geometry,
) {
  const field = byId('field')
  let resizeFrame = 0
  const resize = new ResizeObserver((entries) => {
    view.resize(entries)
    // Disarm a moved press during delivery. Re-render after delivery so the
    // new controls and lanes cannot resize an element the observer just read.
    if (!resizeFrame) {
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0
        view.refresh()
      })
    }
  })
  resize.observe(field)
  wide.addEventListener(
    'change',
    () => {
      view.resize()
      view.refresh()
    },
    { signal },
  )
  byId('game').addEventListener(
    'scroll',
    (event) => {
      if (
        !(event.target instanceof Node) ||
        (!field.contains(event.target) && !stack.contains(event.target))
      ) {
        return
      }
      view.updateBoard()
      view.drawLinks()
    },
    { capture: true, signal },
  )

  // Long prompts and result details can extend above the hand.
  // Keep the stack and recent plays clear of their rendered text.
  const answers = byId('answers')
  const stack = byId('stack')
  const game = byId('game')
  const board = game.closest('[data-board]')
  const practice = board?.querySelector<HTMLElement>('[data-practice-controls], [data-live-guide]')
  let lossReview = board?.querySelector<HTMLElement>('[data-loss-review]')
  function alignRail() {
    if (wide.matches) {
      const panel = answers.querySelector('.casting[data-beside][open]')
      const bounds = (
        game.hasAttribute('data-magnified') ? byId('table') : field
      ).getBoundingClientRect()
      const command = panel ?? byId('decision')
      // A board without a decision keeps nothing clear.
      let top = command.getClientRects().length
        ? command.getBoundingClientRect().top
        : bounds.bottom + 12
      if (practice && !panel && practice.offsetHeight) {
        top = Math.min(top, byId('game').getBoundingClientRect().bottom - 128)
        practice.style.setProperty(
          '--practice-bottom',
          game.getBoundingClientRect().bottom - top + 12 + 'px',
        )
        top -= practice.offsetHeight + 12
      }
      if (lossReview) {
        top = Math.min(top, lossReview.getBoundingClientRect().top)
      }
      const clearance = Math.max(8, bounds.bottom - top + 12)
      // The table reaches below the field at a Commander pod, and the plays stand on the table.
      const floor = Math.max(bounds.bottom, byId('table').getBoundingClientRect().bottom)
      game.style.setProperty('--plays-clearance', Math.max(8, floor - top + 12) + 'px')
      game.style.setProperty('--command-clearance', clearance + 'px')
      // The top half of the Commander rail belongs to the far seat.
      const room = bounds.height * (game.dataset['tabletop'] === 'pod' ? 0.47 : 1) - clearance
      const covered = Math.max(0, stack.childElementCount - 1)
      // Allow for the controller caption and each exposed title in stack.css.
      const height = room - 32 - covered * 42
      // A deep fan needs enough of the front card left to read its effect.
      stack.toggleAttribute('data-room', height >= (covered >= 3 ? 180 : 120))
      stack.toggleAttribute('data-short', height < 222)
      stack.style.setProperty('--stack-height', Math.max(0, height) + 'px')
      // Stop the scroll window at a whole row. Text can wrap differently for
      // each owner and target, so measure the rendered buttons.
      let rows = 0
      if (covered && getComputedStyle(stack).flexDirection === 'column') {
        for (const row of stack.children) {
          const next = (row as HTMLElement).offsetTop + row.getBoundingClientRect().height + 4
          if (next > room) {
            break
          }
          rows = next
        }
      }
      stack.style.setProperty('--rows-height', rows ? rows + 'px' : 'auto')
      view.drawLinks()
    }
  }
  const rail = new ResizeObserver(alignRail)
  if (practice) {
    rail.observe(practice)
  }
  if (lossReview) {
    rail.observe(lossReview)
  }
  for (const id of ['decision', 'stack', 'end-turn', 'field']) {
    rail.observe(byId(id))
  }
  // React can move an unchanged stack after the board has rendered.
  const dialogs = new MutationObserver(() => {
    const panel = answers.querySelector('.casting[data-beside][open]')
    if (panel) {
      rail.observe(panel)
    }
    const review = board?.querySelector<HTMLElement>('[data-loss-review]')
    if (review !== lossReview) {
      if (lossReview) {
        rail.unobserve(lossReview)
      }
      lossReview = review
      if (lossReview) {
        rail.observe(lossReview)
      }
    }
    alignRail()
  })
  dialogs.observe(answers, {
    subtree: true,
    childList: true,
    attributeFilter: ['open', 'data-beside'],
  })
  dialogs.observe(stack, { childList: true })
  if (board) {
    dialogs.observe(board, { childList: true })
  }
  signal.addEventListener(
    'abort',
    () => {
      cancelAnimationFrame(resizeFrame)
      resize.disconnect()
      rail.disconnect()
      dialogs.disconnect()
    },
    { once: true },
  )

  const observed = new WeakSet<Element>()
  return function observeLanes() {
    for (const row of field.querySelectorAll('.row,.lands')) {
      if (!observed.has(row)) {
        resize.observe(row)
        observed.add(row)
      }
    }
  }
}
