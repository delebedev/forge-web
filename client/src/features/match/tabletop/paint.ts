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
    rules: read('face-rules'),
  }
}
type Mark = 'normal' | 'possible' | 'hover' | 'paired' | 'selected' | 'chosen'

/** A chosen target is 'chosen': a check like a chosen hand card's, not only a lift. */
export function markOf(
  el: Pick<HTMLElement, 'classList' | 'dataset'>,
  kind: string,
  paying: boolean,
  dragged: boolean,
  hovered: boolean,
): Mark {
  const has = (name: string) => el.classList.contains(name)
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

export function paint(
  card: Card,
  kind: string,
  width: number,
  height: number,
  image: HTMLImageElement | null | undefined,
  mark: Mark,
  palette: ReturnType<typeof cardStyle>,
  count = 1,
  exposed?: number,
  paying = 0,
  battlefieldCaption = false,
) {
  const { ink: ivory, stock: graphite, ui: sans, title: serif } = palette
  const rules = '500 8.5px ' + palette.rules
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
  } else if (kind === 'hand') {
    const face = card.face
    const land = face.material === 'land'
    const pips = Array.from(
      (card.outsideOffer?.cost || face.manaCost || '').matchAll(/\{([^}]+)\}/g),
      (m) => m[1],
    )
    const bar = land ? '#73674f' : pips.includes('R') ? '#6a3529' : '#364a3b'
    panel(3, 3, 94, h - 6, 3, bar)
    // Keep costs on the visible part of the title strip as the hand fills.
    const edge = Math.min(100, (exposed ?? 1) * 100)
    const spacing = Math.min(13, Math.max(0, edge - 12) / Math.max(1, pips.length))
    const room = Math.max(0, edge - 12 - pips.length * spacing)
    const title = '700 10px ' + serif
    ctx.font = title
    let name = card.view.faceDown && card.outsideOffer ? card.outsideOffer.name : card.name
    if (exposed != null && ctx.measureText(name).width > room * 1.65) {
      while (name && ctx.measureText(name + '…').width > room * 1.4) {
        name = name.slice(0, -1)
      }
      name += '…'
    }
    text(name, 6, 11.5, room, title, ivory, 'left')
    for (const [i, pip] of pips.entries()) {
      const x = edge - 11 - (pips.length - i - 1) * spacing
      panel(
        x - 5.8,
        5.7,
        11.6,
        11.6,
        5.8,
        pip === 'R' ? '#eea086' : pip === 'G' ? '#aad5a6' : ivory,
      )
      text(pip, x, 12, 9, '700 9px ' + sans, graphite)
    }
    const creature = card.power != null && card.toughness != null
    const typeY = h - (creature ? 41 : card.text && !land ? 49 : 12)
    art(3, 20, 94, typeY - 27, 0)
    if (card.tax) {
      panel(63, 22, 33, 20, 6, graphite)
      text('+' + card.tax, 79, 33, 28, 'bold 16px ' + sans, palette.available)
    }
    text(face.typeLine, 7, typeY, 86, '700 8px ' + serif, ivory, 'left')
    if (creature) {
      panel(3, typeY + 7, 94, 31, 2, '#e5e1d7')
      // A truncated ability must still read as a preview. Tap for full rules.
      const ability = (card.text || '')
        .split('(')[0]
        .trim()
        .replace('{T}: Add {G}.', 'Tap for green')
        .replaceAll('{G}', 'G')
        .replaceAll(/[{}]/g, '')
      ctx.font = rules
      const words = ability.split(/\s+/)
      for (const [i, width] of [84, 58].entries()) {
        let line = words.shift() || ''
        while (words.length && ctx.measureText(line + ' ' + words[0]).width <= width) {
          line += ' ' + words.shift()
        }
        if (i === 1 && words.length) {
          line += '…'
        }
        text(line, 7, typeY + 14 + i * 9, width, rules, graphite, 'left')
      }
      text(
        card.power + '/' + card.toughness,
        92,
        h - 10,
        30,
        '700 13px ' + serif,
        graphite,
        'right',
      )
    } else if (card.text && !land) {
      panel(3, typeY + 7, 94, 39, 2, '#e5e1d7')
      ctx.font = rules
      const lines: string[] = []
      for (const word of card.text.trim().split(/\s+/)) {
        const next = lines.length ? lines.at(-1) + ' ' + word : word
        if (lines.length && ctx.measureText(next).width <= 85) {
          lines[lines.length - 1] = next
        } else {
          lines.push(word)
        }
      }
      if (lines.length > 4) {
        lines.length = 4
        lines[3] += '…'
      }
      const step = 9
      lines.forEach((line, i) => text(line, 7, typeY + 13 + i * step, 86, rules, graphite, 'left'))
    }
  } else {
    const top = titled ? 17 : 3
    art(3, top, 94, h - top - 3, 3)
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
    const limit = card.sick ? 3 : 4
    for (const [i, glyph] of marks.slice(0, limit).entries()) {
      const artifact = kind === 'support' && /\bArtifact\b/i.test(card.type)
      const r = artifact ? 15 : 12
      const x = 2 + r + i * r * 2,
        y = top + r
      panel(x - r, y - r, r * 2, r * 2, artifact ? 4 : r, artifact ? ivory : graphite)
      if (i === limit - 1 && marks.length > limit) {
        text('+' + (marks.length - i), x, y + 1, 20, 'bold 14px ' + sans)
      } else {
        text(glyph, x, y, r * 1.6, r * 1.42 + 'px Mana', artifact ? graphite : ivory)
      }
    }
    if (card.power != null && card.toughness != null) {
      // Only the miniature counts down marked damage. Inspection retains
      // actual toughness and the amount marked, including on survivors.
      const left = card.power + '/'
      const right = String(card.toughness - (card.damage || 0))
      const font = 'bold 20px ' + sans
      ctx.font = font
      const lw = ctx.measureText(left).width
      const rw = ctx.measureText(right).width
      const x = 91 - rw
      panel(x - lw - 6, h - 27, lw + 12 + rw, 25, 4, graphite)
      text(left, x, h - 13, lw, font, ivory, 'right')
      text(right, x, h - 13, rw, font, card.damage ? palette.damage : ivory, 'left')
    }
  }
  if (kind !== 'hand') {
    if (card.value != null && card.power == null) {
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
      text(card.value, x, y, r * 1.5, 'bold ' + r * 1.26 + 'px ' + sans)
    }
    const counters =
      card.counters?.filter(
        (c) => !card.value || !['loyalty', 'defense'].includes(c.name.toLowerCase()),
      ) ?? []
    const counter = counters[0]
    if (counter) {
      const y = h - 14 - (card.tapped ? 24 : 0)
      const classes = counterIcon(counter.name)
      const glyph = classes && symbol(classes)
      panel(3, y - 12, 39, 23, 5, graphite)
      text(glyph || counter.name.slice(0, 2), 13, y, 16, glyph ? '15px Mana' : 'bold 11px ' + sans)
      text(
        String(counter.count) + (counters.length > 1 ? '…' : ''),
        31,
        y + 1,
        19,
        'bold 16px ' + sans,
        counter.name === '-1/-1' ? palette.damage : palette.available,
      )
    }
    if (card.identity || card.face.layout === 'two-faced') {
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
      const y = h - (counter || card.tapped ? 40 : 15)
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
    if (count > 1) {
      panel(3, h / 2 - 12, 40, 24, 4, graphite)
      text('×' + count, 23, h / 2 + 1, 37, 'bold 18px ' + sans, ivory, 'center')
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
  }
  if (card.sick) {
    const y = kind !== 'hand' && titled ? 31 : 16
    ctx.save()
    ctx.translate(84, y)
    ctx.beginPath()
    ctx.arc(0, 0, 14, 0, 2 * Math.PI)
    ctx.fillStyle = graphite
    ctx.fill()
    ctx.strokeStyle = palette.available
    ctx.lineWidth = 2
    ctx.stroke(
      new Path2D('M-7 -9H7M-7 9H7M-5 -9V-6Q-5 -3 0 0Q5 3 5 6V9M5 -9V-6Q5 -3 0 0Q-5 3 -5 6V9'),
    )
    ctx.fillStyle = ivory
    ctx.fill(new Path2D('M-4 -5H4L0 -1ZM-4 7L0 4L4 7Z'))
    ctx.restore()
  }
  if (kind !== 'hand') {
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
  }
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
