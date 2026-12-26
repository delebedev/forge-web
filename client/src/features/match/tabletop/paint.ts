import { creaturePlate } from './lettering'
import { creatureValues } from '@shared/cards/creature-values'
import {
  enamel,
  counterStone,
  protection,
  tokenStock,
  tokenCount,
  loyaltyShield,
} from './effects/finishes'
import { CounterType, GameObjectType } from '@engine/generated/gre'
import type { Card } from './cards'
import { counterIcon, keywordIcons } from '@shared/cards/mana'

// Read the installed Mana stylesheet once per symbol. The texture cache
// repaints when the webfont loads, including on the first cold deal.
const glyphs = new Map<string, string>()
function symbol(classes: string) {
  if (!glyphs.has(classes)) {
    const sample = document.createElement('i')
    sample.className = classes
    document.body.append(sample)
    const content = getComputedStyle(sample, '::before').content
    sample.remove()
    glyphs.set(classes, /^["']/.test(content) ? content.slice(1, -1) : '')
  }
  return glyphs.get(classes)!
}
function symbols(card: Card, kind: string) {
  if (kind === 'support' || kind === 'attachment') {
    return []
  }
  const marks: { glyph: string; tone?: string }[] = keywordIcons(
    card.keywords.map((keyword) => ({ keyword, text: keyword })),
  )
    .map((icon) => ({
      tone: card.granted?.includes(icon.label) ? '#80ceff' : enamel[icon.label.toLowerCase()],
      glyph: symbol(
        icon.label.toLowerCase() === 'double strike' ? 'ms ms-ability-double-strike' : icon.classes,
      ),
    }))
    .filter((icon) => icon.glyph)
  if (card.view.ringBearer) {
    marks.unshift({ glyph: symbol('ms ms-ability-ring-bearer') })
  }
  return marks
}
// Read once per board sync. Canvas takes resolved CSS colors and font stacks.
// Card lettering scales in hundredths of face width, independently of the UI.
export function cardStyle(style: CSSStyleDeclaration) {
  const read = (role: string) => style.getPropertyValue('--' + role).trim()
  return {
    ink: read('ink'),
    stock: read('card-stock'),
    available: read('available'),
    selected: read('chosen'),
    paired: read('warm'),
    ui: read('public-body'),
    title: read('face-title'),
  }
}
type Mark =
  'mana' | 'attacking' | 'normal' | 'possible' | 'hover' | 'paired' | 'selected' | 'chosen'

/** A chosen target is 'chosen': a check like a chosen hand card's, not only a lift. */
export function markOf(
  el: Pick<HTMLElement, 'classList' | 'dataset'>,
  kind: string,
  paying: boolean,
  dragged: boolean,
  hovered: boolean,
): Mark {
  const has = (name: string) => el.classList.contains(name)
  if (has('attacking') && has('selected')) {
    return 'attacking'
  }
  return paying
    ? 'paired'
    : has('selected') && el.dataset['targetIndex'] != null
      ? 'chosen'
      : dragged || has('selected')
        ? 'selected'
        : hovered
          ? 'hover'
          : has('possible') || (kind === 'support' && has('source'))
            ? 'possible'
            : kind === 'blocker' && has('source')
              ? 'mana'
              : has('paired')
                ? 'paired'
                : 'normal'
}

// The crest already shows one live number. Keep space for two other
// counters, including a Saga's chapter even on a heavily modified creature.
export function counterBadges(counters: Card['counters'], crest?: Card['face']['layout']) {
  const shown =
    crest === 'planeswalker'
      ? CounterType.Loyalty
      : crest === 'battle'
        ? CounterType.Defense
        : undefined
  const rest = counters?.filter((c) => c.type !== shown) ?? []
  if (rest.length > 2) {
    rest.sort((a, b) => Number(b.type === CounterType.Lore) - Number(a.type === CounterType.Lore))
  }
  return { visible: rest.slice(0, 2), more: rest.length > 2 }
}

/** Splits a name into at most two lines that fit `max`; a longer last line is left to be squeezed. */
export function nameLines(name: string, max: number, measure: (line: string) => number): string[] {
  const words = name.split(' ')
  let first = words.shift()!
  while (words.length && measure(`${first} ${words[0]}`) <= max) {
    first += ' ' + words.shift()
  }
  return words.length ? [first, words.join(' ')] : [first]
}

export function paint(
  card: Card,
  kind: string,
  width: number,
  height: number,
  image: HTMLImageElement | null | undefined,
  mark: Mark,
  palette: ReturnType<typeof cardStyle>,
  count = 1,
  paying = 0,
  battlefieldCaption = false,
  requirement?: { label: string; met: boolean } | '',
  aiming = false,
) {
  const { ink: ivory, stock: graphite, ui: sans, title: serif } = palette
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const h = (100 * canvas.height) / canvas.width
  ctx.scale(canvas.width / 100, canvas.width / 100)
  ctx.imageSmoothingQuality = 'high'
  ctx.textBaseline = 'middle'
  const accent = {
    normal: '',
    mana: '#d2e7fa',
    attacking: palette.paired,
    possible: palette.available,
    hover: ivory,
    paired: palette.paired,
    selected: palette.selected,
    chosen: palette.selected,
  }[mark]

  function panel(x: number, y: number, w: number, height: number, radius: number, colour: string) {
    ctx.beginPath()
    ctx.roundRect(x, y, w, height, radius)
    ctx.fillStyle = colour
    ctx.fill()
  }

  function text(
    value: string,
    x: number,
    y: number,
    max: number,
    font: string,
    colour = ivory,
    align: CanvasTextAlign = 'center',
  ) {
    ctx.font = font
    ctx.textAlign = align
    ctx.fillStyle = colour
    ctx.fillText(value, x, y, max)
  }

  function art(x: number, y: number, w: number, height: number, radius: number) {
    panel(x, y, w, height, radius, '#373834')
    if (!image?.naturalWidth) {
      if (kind === 'land') {
        text(card.name, 50, h * 0.44, 88, '700 14px ' + serif)
      }
      return
    }
    const scale = Math.max(w / image.naturalWidth, height / image.naturalHeight)
    const sw = w / scale,
      sh = height / scale
    ctx.save()
    ctx.clip()
    ctx.drawImage(
      image,
      (image.naturalWidth - sw) / 2,
      (image.naturalHeight - sh) / 2,
      sw,
      sh,
      x,
      y,
      w,
      height,
    )
    ctx.restore()
  }

  const token = card.view.objectType === GameObjectType.Token && !card.view.faceDown
  const restricted =
    !card.view.faceDown && !!card.view.combatRestrictions?.includes("Can't be blocked")
  const titled = battlefieldCaption || !image?.naturalWidth
  panel(0, 0, 100, h, 6, graphite)
  if (kind === 'land') {
    if (!card.tapped) {
      art(3, 3, 94, h - 6, 3)
    } else {
      ctx.save()
      ctx.translate(100, 0)
      ctx.rotate(Math.PI / 2)
      art(3, 3, h - 6, 94, 3)
      ctx.restore()
      panel(3, 3, 94, h - 6, 3, 'rgba(18,17,16,.24)')
    }
    if (count > 1) {
      const label = String(count)
      const width = 16 + label.length * 14
      panel(97 - width, 3, width, 28, 4, graphite)
      text(label, 97 - width / 2, 18, width - 6, '700 22px ' + sans, ivory)
    }
    if (paying && count > 1) {
      panel(4, h - 33, 53, 29, 6, graphite)
      text(symbol('ms ms-tap') || '↷', 19, h - 18, 22, '20px Mana', palette.paired)
      text(String(paying), 42, h - 18, 22, 'bold 21px ' + sans, ivory)
    }
  } else {
    const marks = symbols(card, kind)
    if (kind === 'blocker' && card.view.tapForMana) {
      marks.unshift({ glyph: symbol('ms ms-tap') || '↷' })
    }
    // Without a picture the name is what tells the card apart, so it is larger. It wraps only
    // where no marks follow it: they keep their place above the counts and labels.
    const title = card.name.split(',')[0] || card.name
    const pictured = !!image?.naturalWidth
    const width = (line: string) => ctx.measureText(line).width
    let size = pictured ? 9.8 : 13.5
    ctx.font = `700 ${size}px ${serif}`
    if (marks.length && !pictured) {
      size = Math.max(9.8, Math.min(size, (size * 88) / width(title)))
    }
    const lines = !titled ? [] : pictured || marks.length ? [title] : nameLines(title, 88, width)
    const top = titled ? 1.5 + lines.length * (size + 0.2) + 3.5 : 3
    art(3, 3, 94, h - 6, 3)
    protection(ctx, card.keywords, top, h, aiming || mark === 'hover')
    if (token) {
      tokenStock(ctx, h)
    }
    if (titled) {
      ctx.save()
      const shade = ctx.createLinearGradient(0, 3, 0, 24)
      shade.addColorStop(0, '#0e0d0bd9')
      shade.addColorStop(0.43, '#100e0dcc')
      shade.addColorStop(1, '#100e0d00')
      ctx.fillStyle = shade
      ctx.beginPath()
      ctx.roundRect(3, 3, 94, 21, 3)
      ctx.fill()
      ctx.shadowColor = '#000'
      ctx.shadowBlur = 2
      for (const [i, line] of lines.entries()) {
        text(line, 6, 3 + size * (i + 0.7), 88, `700 ${size}px ${serif}`, '#fff7e7', 'left')
      }
      ctx.restore()
    }
    if (card.tapped) {
      ctx.fillStyle = 'rgba(18,17,16,.32)'
      ctx.fillRect(3, top, 94, h - top - 3)
    }
    const limit = 4
    const marksCount = marks.length + Number(restricted)
    for (let i = 0; i < Math.min(marksCount, limit); i++) {
      const x = 12 + (i % 2) * 19
      const y = h - 13 - Math.floor(i / 2) * 19
      if (i === 0 && restricted) {
        panel(x - 9, y - 9, 18, 18, 3, graphite)
        ctx.fillStyle = '#f4cb57'
        ctx.beginPath()
        ctx.moveTo(x - 6, y - 7)
        ctx.lineTo(x + 6, y - 7)
        ctx.quadraticCurveTo(x + 7, y + 4, x, y + 7)
        ctx.quadraticCurveTo(x - 7, y + 4, x - 6, y - 7)
        ctx.fill()
        text('!', x, y, 10, '900 14px ' + sans, graphite)
        continue
      }
      const { glyph, tone } = marks[i - Number(restricted)]!
      panel(x - 9, y - 9, 18, 18, 3, tone || ivory)
      if (i === limit - 1 && marksCount > limit) {
        text('+' + (marksCount - i), x, y + 1, 17, 'bold 13px ' + sans, graphite)
      } else {
        text(glyph, x, y, 15, '14px Mana', graphite)
      }
    }
    if (card.power != null && card.toughness != null) {
      const values = creatureValues(card.view.powerToughness, card.view.modifiedStats, card.damage)
      if (values) {
        creaturePlate(ctx, values, h, serif)
      }
    }
  }
  const crest = card.power == null ? card.value : undefined
  if (crest != null && card.face.layout === 'planeswalker') {
    loyaltyShield(ctx, h, crest, serif)
  } else if (crest != null) {
    const r = 16
    const x = 98 - r,
      y = h - r - 2
    const glyph = symbol('ms ms-defense')
    if (glyph) {
      ctx.lineWidth = 3
      ctx.strokeStyle = ivory
      ctx.font = r * 2 + 'px Mana'
      ctx.textAlign = 'center'
      ctx.strokeText(glyph, x, y)
      text(glyph, x, y, r * 2, ctx.font, graphite)
    } else {
      panel(x - r, y - r, r * 2, r * 2, 6, graphite)
    }
    text(crest, x, y, r * 1.5, 'bold ' + r * 1.26 + 'px ' + sans)
  }
  const { visible: badges, more } = counterBadges(
    card.counters,
    crest != null ? card.face.layout : undefined,
  )
  const bottom = h - 14
  for (const [index, counter] of badges.entries()) {
    const y = kind === 'land' ? bottom - index * 22 : 28 + index * 22
    const classes = counterIcon(counter.name)
    const glyph = classes && symbol(classes)
    ctx.save()
    if (kind !== 'land') {
      ctx.translate(56, 0)
    }
    counterStone(ctx, counter, glyph, y, index === 1 && more, sans)
    ctx.restore()
  }
  if (requirement) {
    // Stays while the creature is declared; it stands out until the requirement is met.
    const label = requirement.label + (count > 1 ? ' ×' + count : '')
    const { met } = requirement
    panel(3, h / 2 - 10, 94, 20, 4, met ? graphite : palette.paired)
    text(label, 50, h / 2, 86, 'bold 14px ' + sans, met ? ivory : graphite)
  } else if (card.identity || card.face.layout === 'two-faced') {
    panel(53, h / 2 - 10, 44, 19, 4, graphite)
    text(
      card.identity?.includes('copy') ? 'Copy' : (card.identity ?? '⇄'),
      75,
      h / 2,
      39,
      'bold 13px ' + sans,
    )
  }
  if (!restricted && card.modifiers?.some((m) => m.warning)) {
    const y = bottom - 22
    panel(3, y - 12, 26, 24, 5, graphite)
    ctx.beginPath()
    ctx.moveTo(16, y - 9)
    ctx.lineTo(26, y + 8)
    ctx.lineTo(6, y + 8)
    ctx.closePath()
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    ctx.strokeStyle = palette.paired
    ctx.stroke()
    text('!', 16, y + 2, 10, '800 12px ' + sans, palette.paired)
  }
  if (count > 1 && kind !== 'land' && !requirement) {
    const x = badges.length > 1 || card.tapped ? 75 : 23
    if (token) {
      tokenCount(ctx, x, h / 2, count, sans)
    } else {
      panel(x - 20, h / 2 - 12, 40, 24, 4, graphite)
      text('×' + count, x, h / 2 + 1, 37, 'bold 18px ' + sans, ivory, 'center')
    }
  }
  for (const [i, door] of card.doors.entries()) {
    const x = i ? 74 : 26
    const y = h - 18
    panel(x - 20, y - 15, 40, 29, 4, graphite)
    ctx.strokeStyle = ctx.fillStyle = door.unlocked ? palette.available : ivory
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(x + (door.unlocked ? 9 : 0), y - 4, 5, Math.PI, 2 * Math.PI)
    ctx.lineTo(x + (door.unlocked ? 14 : 5), y)
    ctx.stroke()
    ctx.fillRect(x - 9, y - 2, 18, 12)
  }
  if (card.phasedOut) {
    panel(2, 2, 96, h - 4, 4, 'rgba(20,20,20,.72)')
    text('Phased out', 50, h / 2, 90, 'bold 15px ' + sans)
  }
  // Light catches the upper edge of the stock, with a fine dark reveal
  // between the edge and the illustration.
  const rim = ctx.createLinearGradient(0, 0, 24, h)
  rim.addColorStop(0, '#b6a994')
  rim.addColorStop(0.35, '#766e61')
  rim.addColorStop(0.78, '#454139')
  rim.addColorStop(1, '#817766')
  ctx.strokeStyle = rim
  ctx.lineWidth = 1.15
  ctx.beginPath()
  ctx.roundRect(1.4, 1.4, 97.2, h - 2.8, 4.8)
  ctx.stroke()
  if (accent) {
    ctx.beginPath()
    ctx.roundRect(1.5, 1.5, 97, h - 3, 5)
    ctx.lineWidth = mark === 'mana' ? 1.8 : mark === 'possible' ? 2.6 : mark === 'chosen' ? 4 : 3
    ctx.strokeStyle = accent
    ctx.stroke()
  }
  if (mark === 'chosen') {
    ctx.beginPath()
    ctx.arc(50, h * 0.36, 15, 0, 2 * Math.PI)
    ctx.fillStyle = palette.selected
    ctx.fill()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = graphite
    ctx.stroke()
    ctx.strokeStyle = '#1e1914'
    ctx.lineWidth = 4
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.stroke(new Path2D(`M42 ${h * 0.36}l5.5 5.5l10.5 -11`))
  }
  return canvas
}
