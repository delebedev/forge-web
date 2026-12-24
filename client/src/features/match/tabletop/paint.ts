import { creatureValues } from '@shared/cards/creature-values'
import { CounterType } from '@engine/generated/gre'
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
    if (card.face.layout === 'planeswalker') {
      return [symbol('ms ms-planeswalker')]
    }
    return ['artifact', 'enchantment']
      .filter((t) => card.type.toLowerCase().includes(t))
      .map((t) => symbol('ms ms-' + t))
  }
  const marks = keywordIcons(card.keywords.map((keyword) => ({ keyword, text: keyword })))
    .map((icon) =>
      symbol(
        icon.label.toLowerCase() === 'double strike' ? 'ms ms-ability-double-strike' : icon.classes,
      ),
    )
    .filter(Boolean)
  if (card.view.ringBearer) {
    marks.unshift(symbol('ms ms-ability-ring-bearer'))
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
    damage: read('damage'),
    ui: read('public-body'),
    title: read('face-title'),
  }
}
type Mark = 'attacking' | 'normal' | 'possible' | 'hover' | 'paired' | 'selected' | 'chosen'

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
    attacking: palette.paired,
    possible: palette.available,
    hover: ivory,
    paired: palette.paired,
    selected: palette.selected,
    chosen: palette.selected,
  }[mark]

  // Keep the name, keywords and combat numbers above the veil.
  function veil(top: number) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(3, top, 94, h - top - 3, 3)
    ctx.clip()
    const mist = ctx.createRadialGradient(51, h * 0.54, 5, 50, h * 0.54, 58)
    mist.addColorStop(0, 'rgba(65,68,86,.13)')
    mist.addColorStop(0.7, 'rgba(111,130,158,.38)')
    mist.addColorStop(1, 'rgba(181,211,227,.62)')
    ctx.fillStyle = mist
    ctx.fillRect(3, top, 94, h)
    ctx.translate(50, (h + top) / 2)
    ctx.rotate(-0.38)
    for (let i = 0; i < 2; i++) {
      const wisp = ctx.createLinearGradient(-54, 0, 54, 0)
      wisp.addColorStop(0, 'rgba(217,239,255,.08)')
      wisp.addColorStop(0.55, 'rgba(217,239,255,.62)')
      wisp.addColorStop(1, 'rgba(217,239,255,.1)')
      ctx.fillStyle = wisp
      ctx.beginPath()
      ctx.moveTo(-65, -1)
      ctx.bezierCurveTo(-46, -40, 40, -35, 43, -7)
      ctx.bezierCurveTo(24, -32, -36, -22, -65, 13)
      ctx.fill()
      ctx.rotate(Math.PI)
    }
    ctx.restore()
  }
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

  function tapped() {
    panel(10, h - 26, 24, 23, 4, graphite)
    ctx.strokeStyle = ivory
    ctx.lineWidth = 2.7
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(16, h - 9)
    ctx.lineTo(16, h - 17)
    ctx.quadraticCurveTo(16, h - 20, 20, h - 20)
    ctx.lineTo(27, h - 20)
    ctx.lineTo(27, h - 12)
    ctx.moveTo(22, h - 16)
    ctx.lineTo(27, h - 11)
    ctx.lineTo(32, h - 16)
    ctx.stroke()
  }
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
      tapped()
    }
    if (count > 1) {
      panel(53, 3, 44, 38, 5, graphite)
      text(String(count), 75, 23, 39, '700 33px ' + sans, ivory, 'center')
    }
    if (paying && count > 1) {
      panel(3, h - 32, 65, 29, 4, palette.paired)
      text(paying + ' tap', 35, h - 17, 61, 'bold 18px ' + sans, graphite, 'center')
    }
  } else {
    const top = titled ? 17 : 3
    art(3, top, 94, h - top - 3, 3)
    if (card.sick) {
      veil(top)
    }
    if (titled) {
      const title = card.name.split(',')[0] || card.name
      text(title, 6, 9.5, 88, '600 12.7px ' + serif, ivory, 'left')
    }
    if (card.tapped) {
      ctx.fillStyle = 'rgba(18,17,16,.32)'
      ctx.fillRect(3, top, 94, h - top - 3)
      tapped()
    }
    const marks = symbols(card, kind)
    const limit = 4
    for (const [i, glyph] of marks.slice(0, limit).entries()) {
      const artifact = kind === 'support' && /\bArtifact\b/i.test(card.type)
      const r = artifact ? 15 : 10
      const x = 2 + r + i * r * 2,
        y = top + r
      panel(x - r, y - r, r * 2, r * 2, artifact ? 4 : r, artifact ? ivory : '#191916dd')
      if (i === limit - 1 && marks.length > limit) {
        text('+' + (marks.length - i), x, y + 1, 20, 'bold 14px ' + sans)
      } else {
        text(glyph, x, y, r * 1.6, r * 1.42 + 'px Mana', artifact ? graphite : ivory)
      }
    }
    if (card.power != null && card.toughness != null) {
      // Only the miniature counts down marked damage. Inspection retains
      // actual toughness and the amount marked, including on survivors.
      const values = creatureValues(card.view.powerToughness, card.view.modifiedStats, card.damage)!
      const font = 'bold 20px ' + sans
      ctx.font = font
      const pw = ctx.measureText(values.power).width
      const slash = ctx.measureText('/').width
      const tw = ctx.measureText(values.toughness).width
      const start = 91 - tw - slash - pw
      const paper = '#eee8db'
      const ink = '#272425'
      const changed = '#1167a0'
      panel(start - 7, h - 28, pw + slash + tw + 14, 26, 4, graphite)
      panel(start - 6, h - 27, pw + slash + tw + 12, 24, 3, paper)
      text(values.power, start, h - 14, pw, font, values.powerChanged ? changed : ink, 'left')
      text('/', start + pw, h - 14, slash, font, ink, 'left')
      text(
        values.toughness,
        91,
        h - 14,
        tw,
        font,
        values.hurt ? '#ac2419' : values.toughnessChanged ? changed : ink,
        'right',
      )
      if (values.hurt) {
        // A scar remains visible when a modified toughness also has damage.
        ctx.beginPath()
        ctx.moveTo(82, h - 29)
        ctx.lineTo(91, h - 48)
        ctx.lineTo(87, h - 29)
        ctx.moveTo(90, h - 29)
        ctx.lineTo(96, h - 43)
        ctx.lineTo(94, h - 29)
        ctx.fillStyle = '#ba3225'
        ctx.fill()
      }
    }
  }
  const crest = card.power == null ? card.value : undefined
  if (crest != null) {
    // A loyalty crest and a defense shield remain legible when the same
    // illustration changes size. Use the live counter value on both.
    const battle = card.face.layout === 'battle'
    const r = battle ? 16 : 22
    const x = 98 - r,
      y = h - r - 2
    const glyph = symbol(battle ? 'ms ms-defense' : 'ms ms-loyalty-start')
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
  const bottom = h - 14 - (card.tapped ? 24 : 0)
  for (const [index, counter] of badges.entries()) {
    const y = bottom - index * 22
    const classes = counterIcon(counter.name)
    const glyph = classes && symbol(classes)
    panel(3, y - 10, 39, 21, 4, graphite)
    text(glyph || counter.name.slice(0, 2), 13, y, 16, glyph ? '15px Mana' : 'bold 11px ' + sans)
    text(
      String(counter.count) + (index === 1 && more ? '…' : ''),
      31,
      y + 1,
      19,
      'bold 16px ' + sans,
      counter.name === '-1/-1' ? palette.damage : palette.available,
    )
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
  if (card.modifiers?.some((m) => m.warning)) {
    const y = bottom - badges.length * 22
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
    panel(x - 20, h / 2 - 12, 40, 24, 4, graphite)
    text('×' + count, x, h / 2 + 1, 37, 'bold 18px ' + sans, ivory, 'center')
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
    ctx.lineWidth = mark === 'possible' ? 2.6 : mark === 'chosen' ? 4 : 3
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
