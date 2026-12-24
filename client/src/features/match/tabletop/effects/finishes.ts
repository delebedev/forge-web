import type { Card } from '../cards'

type Pen = CanvasRenderingContext2D

export const enamel: Record<string, string> = {
  hexproof: '#77ebd9',
  ward: '#cca3fa',
  indestructible: '#e9d5a2',
  flying: '#bde6ff',
}

function metal(ctx: Pen, x: number, y: number, w: number, h: number, tone: string) {
  const g = ctx.createLinearGradient(x, y, x + w * 0.38, y + h)
  for (const [i, c] of ['#ffffff', tone, '#54493f', tone, '#fffbe2'].entries()) {
    g.addColorStop(i / 4, c)
  }
  return g
}

// The perimeter and center are separate: even double-digit values keep a full bevel.
export function counterStone(
  ctx: Pen,
  counter: NonNullable<Card['counters']>[number],
  glyph: string | null,
  y: number,
  more: boolean,
  font: string,
) {
  const plus = counter.name === '+1/+1',
    minus = counter.name === '-1/-1'
  const tone = plus ? '#6ce4ef' : minus ? '#ff9985' : '#efce84'
  const inside = plus ? '#165574' : minus ? '#7b2825' : '#654821'
  ctx.save()
  ctx.translate(4, y)
  const shape = new Path2D('M 1 -5 L 6 -10.5 H 30 L 35 -5 V 5 L 30 10.5 H 6 L 1 5 Z')
  ctx.shadowColor = '#000b'
  ctx.shadowBlur = 3
  ctx.shadowOffsetY = 2
  ctx.fillStyle = metal(ctx, 0, -11, 36, 22, tone)
  ctx.fill(shape)
  ctx.shadowColor = 'transparent'
  ctx.translate(18, 0)
  ctx.scale(0.93, 0.875)
  ctx.translate(-18, 0)
  const gem = ctx.createLinearGradient(0, -10, 0, 11)
  gem.addColorStop(0, inside)
  gem.addColorStop(0.48, '#12191e')
  gem.addColorStop(0.9, inside)
  gem.addColorStop(1, tone)
  ctx.fillStyle = gem
  ctx.fill(shape)
  ctx.clip(shape)
  ctx.fillStyle = '#ffffff19'
  ctx.fill(new Path2D('M0 -12H36L0 2Z'))
  ctx.fillStyle = tone
  ctx.font = glyph ? '14px Mana' : 'bold 10px ' + font
  ctx.textAlign = 'center'
  if (plus || minus) {
    ctx.fillRect(4, -1.1, 10, 2.2)
    if (plus) {
      ctx.fillRect(8, -5, 2.2, 10)
    }
  } else {
    ctx.fillText(glyph || counter.name.slice(0, 2), 9, 0.5, 13)
  }
  ctx.font = 'bold 17px ' + font
  ctx.fillStyle = '#fff9e9'
  ctx.fillText(String(counter.count) + (more ? '…' : ''), 23.5, 0.9, 17)
  ctx.restore()
}

// A paper edge and clipped inner corners keep even a single token distinct from a card.
export function tokenStock(ctx: Pen, h: number) {
  ctx.save()
  ctx.strokeStyle = metal(ctx, 0, 0, 100, h, '#e1c48d')
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.roundRect(3.5, 3.5, 93, h - 7, 3)
  ctx.stroke()
  for (const side of [0, 1]) {
    ctx.save()
    if (side) {
      ctx.translate(100, 0)
      ctx.scale(-1, 1)
    }
    ctx.fillStyle = '#d9c9a6'
    ctx.fill(new Path2D('M3 3 h8 l-8 8z'))
    ctx.fill(new Path2D('M3 ' + (h - 3) + ' h10 l-10 -10z'))
    ctx.restore()
  }
  ctx.restore()
}

export function tokenCount(ctx: Pen, x: number, y: number, count: number, font: string) {
  ctx.save()
  ctx.translate(x, y)
  for (const i of [2, 1, 0]) {
    ctx.fillStyle = i ? '#ac9369' : '#30271e'
    ctx.strokeStyle = i ? '#3b2b21' : '#efdbad'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(-16 + i * 2, -9 - i * 2, 30, 19, 3)
    ctx.fill()
    ctx.stroke()
  }
  ctx.textAlign = 'center'
  ctx.fillStyle = '#fff2d1'
  ctx.font = 'bold 14px ' + font
  ctx.fillText('×' + count, -1, 1, 26)
  ctx.restore()
}

// Paint under the keyword row, counters and stats. Aiming intensifies the material;
// legal targets still come solely from the usual targeting outline.
export function protectiveKeyword(key: string) {
  return ['hexproof', 'ward', 'indestructible'].includes(key.toLowerCase())
}

export function protection(ctx: Pen, keywords: string[], top: number, h: number, active: boolean) {
  for (const k of keywords) {
    const key = k.toLowerCase()
    if (!protectiveKeyword(key)) {
      continue
    }
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(3, top, 94, h - top - 3, 3)
    ctx.clip()
    const tone = enamel[key]
    const light = ctx.createLinearGradient(3, 0, 97, 0)
    for (const [p, a] of [
      [0, 'cf'],
      [0.18, '42'],
      [0.4, '00'],
      [0.64, '00'],
      [0.87, '5a'],
      [1, 'f0'],
    ] as const) {
      light.addColorStop(p, tone + a)
    }
    ctx.globalAlpha = active ? 0.92 : 0.26
    ctx.fillStyle = light
    ctx.fillRect(3, top, 94, h - top)
    ctx.strokeStyle = light
    ctx.lineWidth = 0.95
    if (key === 'hexproof') {
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
          const x = 3 + i * 13.5,
            y = top + 15.59 * (j + (i % 2) / 2)
          ctx.beginPath()
          for (let n = 0; n <= 6; n++) {
            ctx.lineTo(x + 9 * Math.cos((n * Math.PI) / 3), y + 9 * Math.sin((n * Math.PI) / 3))
          }
          ctx.stroke()
        }
      }
    } else if (key === 'ward') {
      ctx.translate(50, (top + h) / 2)
      for (const radius of [42, 46]) {
        ctx.beginPath()
        ctx.arc(0, 0, radius, 0, Math.PI * 2)
        ctx.stroke()
      }
      for (let i = 0; i < 48; i++) {
        ctx.fillRect(42.5, -0.55, 3, 1.1)
        if (i % 6 === 0) {
          ctx.fill(new Path2D('M37 0L41 -2L45 0L41 2Z'))
        }
        ctx.rotate(Math.PI / 24)
      }
    } else {
      ctx.strokeStyle = metal(ctx, 0, top, 80, h - top, tone)
      ctx.lineWidth = 2.4
      for (const side of [0, 1]) {
        if (side) {
          ctx.translate(100, 0)
          ctx.scale(-1, 1)
        }
        ctx.stroke(
          new Path2D('M23 ' + (top + 2) + ' H13 L5 ' + (top + 10) + ' V' + (h - 14) + ' l8 8 h10'),
        )
        ctx.fillStyle = '#352e25'
        ctx.beginPath()
        ctx.arc(9, top + 12, 1.8, 0, 7)
        ctx.fill()
      }
    }
    ctx.restore()
  }
}

// Reserve the bottom center for loyalty, clear of counters at the left.
export function loyaltyShield(ctx: Pen, h: number, value: string, serif: string) {
  ctx.save()
  ctx.translate(50, h - 4)
  const shade = ctx.createLinearGradient(0, -51, 0, 0)
  shade.addColorStop(0, '#14111c00')
  shade.addColorStop(1, '#100c18cc')
  ctx.fillStyle = shade
  ctx.fillRect(-47, -51, 94, 51)
  ctx.fillStyle = metal(ctx, -46, -35, 92, 36, '#eac98b')
  ctx.fill(
    new Path2D(
      'M-46 -29 Q-31 -22 -13 -21 L-15 -11 Q-33 -14 -46 -29 M46 -29 Q31 -22 13 -21 L15 -11 Q33 -14 46 -29',
    ),
  )
  const crest = new Path2D(
    'M0 -40 L7 -36 L22 -36 L20 -12 Q18 -6 0 0 Q-18 -6 -20 -12 L-22 -36 L-7 -36 Z',
  )
  ctx.fillStyle = '#191621'
  ctx.fill(crest)
  ctx.strokeStyle = metal(ctx, -20, -40, 40, 40, '#f6d89b')
  ctx.lineWidth = 2.5
  ctx.stroke(crest)
  ctx.font = '700 24px ' + serif
  ctx.textAlign = 'center'
  ctx.fillStyle = '#fff5dc'
  ctx.fillText(value, 0, -18, 34)
  ctx.restore()
}
