import type { ById } from './dom'

type Geometry = { resize(): void; updateBoard(): void; drawLinks(): void }

/** Track battlefield geometry independently of the timing of game messages. */
export function observeTable(
  byId: ById,
  wide: MediaQueryList,
  signal: AbortSignal,
  view: Geometry,
) {
  const field = byId('field')
  const resize = new ResizeObserver(view.resize)
  resize.observe(field)
  wide.addEventListener('change', view.resize, { signal })
  field.addEventListener(
    'scroll',
    () => {
      view.updateBoard()
      view.drawLinks()
    },
    { capture: true, signal },
  )

  // Long prompts can extend above the hand. Keep the stack and recent
  // plays clear of them without guessing the number of wrapped lines.
  const answers = byId('answers')
  function alignRail() {
    if (wide.matches) {
      const panel = answers.querySelector('.casting[data-beside][open]')
      const bottom = field.getBoundingClientRect().bottom
      const top = (panel ?? byId('decision')).getBoundingClientRect().top
      byId('game').style.setProperty('--command-clearance', Math.max(8, bottom - top + 12) + 'px')
      view.drawLinks()
    }
  }
  const rail = new ResizeObserver(alignRail)
  for (const id of ['decision', 'stack', 'end-turn', 'field']) {
    rail.observe(byId(id))
  }
  // React can move an unchanged stack after the board has rendered.
  const dialogs = new MutationObserver(() => {
    const panel = answers.querySelector('.casting[data-beside][open]')
    if (panel) {
      rail.observe(panel)
    }
    alignRail()
  })
  dialogs.observe(answers, {
    subtree: true,
    childList: true,
    attributeFilter: ['open', 'data-beside'],
  })
  signal.addEventListener(
    'abort',
    () => {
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
