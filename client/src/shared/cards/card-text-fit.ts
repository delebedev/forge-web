const RULES_FONT_SCALES = [1, 13 / 14, 12 / 14, 11 / 14]
const MIN_RULES_FONT_SIZE = 4
const MIN_CARD_NAME_SIZE = 6
const CARD_NAME_FIT_STEP = 0.25

// A search can reveal a whole library at once. Read every card at the
// current size before changing any of them, so each pass costs one layout.
const names = new Set<HTMLElement>()
const rules = new Set<HTMLElement>()

function fitText() {
  const titles = Array.from(names).filter((e) => e.isConnected)
  const boxes = Array.from(rules).filter((e) => e.isConnected)
  names.clear()
  rules.clear()
  for (const title of titles) {
    title.style.removeProperty('font-size')
  }
  for (const box of boxes) {
    box.style.removeProperty('font-size')
    box.dataset['density'] = 'comfortable'
  }
  let shrinking = titles
    .map((title) => {
      const range = document.createRange()
      range.selectNodeContents(title)
      const available = title.getBoundingClientRect().width - 1
      const width = range.getBoundingClientRect().width
      const size = parseFloat(getComputedStyle(title).fontSize)
      return { title, range, available, width, size }
    })
    .filter((t) => t.width > t.available && t.available > 0)
  let overflowing = boxes
    .filter((box) => box.clientHeight > 0)
    .map((box) => ({
      box,
      base: parseFloat(getComputedStyle(box).fontSize),
    }))
  for (const t of shrinking) {
    t.size = Math.max(MIN_CARD_NAME_SIZE, (t.size * t.available) / t.width)
    t.title.style.fontSize = t.size + 'px'
  }
  while (shrinking.length) {
    shrinking = shrinking.filter(
      (t) => t.size > MIN_CARD_NAME_SIZE && t.range.getBoundingClientRect().width > t.available,
    )
    for (const t of shrinking) {
      t.size = Math.max(MIN_CARD_NAME_SIZE, t.size - CARD_NAME_FIT_STEP)
      t.title.style.fontSize = t.size + 'px'
    }
  }
  for (const scale of RULES_FONT_SCALES.slice(1)) {
    overflowing = overflowing.filter(({ box }) => box.scrollHeight > box.clientHeight + 1)
    if (!overflowing.length) {
      break
    }
    for (const { box, base } of overflowing) {
      box.dataset['density'] = 'compact'
      box.style.fontSize = Math.max(MIN_RULES_FONT_SIZE, base * scale) + 'px'
    }
  }
}

export function fitCardText(element: HTMLElement, kind: 'title' | 'rules') {
  const pending = kind === 'title' ? names : rules
  let active = true
  function schedule() {
    if (!active) {
      return
    }
    if (!names.size && !rules.size) {
      queueMicrotask(fitText)
    }
    pending.add(element)
  }
  if (document.fonts?.status === 'loading') {
    void document.fonts.ready.then(schedule)
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
  observer?.observe(kind === 'title' ? (element.parentElement ?? element) : element)
  schedule()
  return () => {
    active = false
    pending.delete(element)
    observer?.disconnect()
  }
}
