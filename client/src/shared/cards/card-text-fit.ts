const READABLE_FONT_SCALES = [1, 13 / 14, 12 / 14]
const RULES_FONT_SCALES = [...READABLE_FONT_SCALES, 11 / 14]
/** Miniature ability lists can shrink further than ordinary rules. */
const SECTION_FONT_SCALES = [...RULES_FONT_SCALES, 10 / 14, 9 / 14, 8 / 14, 7 / 14]
const MIN_RULES_FONT_SIZE = 4
const MIN_CARD_NAME_SIZE = 6
const CARD_NAME_FIT_STEP = 0.25

// A search can reveal a whole library at once. Read every card at the
// current size before changing any of them, so each pass costs one layout.
const names = new Set<HTMLElement>()
const rules = new Map<HTMLElement, 'rules' | 'sections'>()

function fitText() {
  const titles = Array.from(names).filter((e) => e.isConnected)
  const boxes = Array.from(rules).filter(([e]) => e.isConnected)
  names.clear()
  rules.clear()
  for (const title of titles) {
    title.style.removeProperty('font-size')
  }
  for (const [box, kind] of boxes) {
    box.style.removeProperty('font-size')
    if (kind === 'rules') {
      box.dataset['density'] = 'comfortable'
    }
  }
  const tooWide = titles
    .map((title) => {
      const range = document.createRange()
      range.selectNodeContents(title)
      const available = title.getBoundingClientRect().width - 1
      const width = range.getBoundingClientRect().width
      const style = getComputedStyle(title)
      const size = parseFloat(style.fontSize)
      const small = style.getPropertyValue('--card-name-small')
      return { title, range, available, width, size, small }
    })
    .filter((t) => t.width > t.available && t.available > 0)
  let overflowing = boxes
    .filter(([box]) => box.clientHeight > 0)
    .map(([box, kind]) => {
      const readable = box.parentElement?.closest('[data-reading-size="readable"]')
      return {
        box,
        kind,
        scales: readable
          ? READABLE_FONT_SCALES
          : kind === 'rules'
            ? RULES_FONT_SCALES
            : SECTION_FONT_SCALES,
        base: parseFloat(getComputedStyle(box).fontSize),
        minimum: readable ? 12 : MIN_RULES_FONT_SIZE,
      }
    })
  // Cards in piles share two sizes, so their names line up. Other names shrink until they fit.
  for (const t of tooWide.filter(({ small }) => small)) {
    t.title.style.fontSize = t.small
  }
  let shrinking = tooWide.filter(({ small }) => !small)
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
  for (let step = 1; ; step++) {
    overflowing = overflowing.filter(
      ({ box, scales }) => step < scales.length && box.scrollHeight > box.clientHeight + 1,
    )
    if (!overflowing.length) {
      break
    }
    for (const { box, kind, scales, base, minimum } of overflowing) {
      if (kind === 'rules') {
        box.dataset['density'] = 'compact'
      }
      box.style.fontSize = Math.max(minimum, base * scales[step]!) + 'px'
    }
  }
}

export function fitCardText(element: HTMLElement, kind: 'title' | 'rules' | 'sections') {
  const pending = kind === 'title' ? names : rules
  let active = true
  function schedule() {
    if (!active) {
      return
    }
    if (!names.size && !rules.size) {
      queueMicrotask(fitText)
    }
    if (kind === 'title') {
      names.add(element)
    } else {
      rules.set(element, kind)
    }
  }
  // A font can start loading only once this text is laid out, and changes how it wraps.
  document.fonts?.addEventListener?.('loadingdone', schedule)
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
  observer?.observe(kind === 'title' ? (element.parentElement ?? element) : element)
  schedule()
  return () => {
    active = false
    pending.delete(element)
    observer?.disconnect()
    document.fonts?.removeEventListener?.('loadingdone', schedule)
  }
}
