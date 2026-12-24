import type { creatureValues } from '@shared/cards/creature-values'

type Stats = NonNullable<ReturnType<typeof creatureValues>>

// Only the miniature counts down marked damage. Inspection shows actual toughness.
export function creaturePlate(
  ctx: CanvasRenderingContext2D,
  stats: Stats,
  h: number,
  serif: string,
) {
  ctx.save()
  ctx.translate(97, h - 3)
  ctx.scale(0.94, 0.94)
  ctx.font = '700 16px ' + serif
  const left = ctx.measureText(stats.power).width
  const right = ctx.measureText(stats.toughness).width
  const width = Math.min(56, Math.max(40, left + right + 17))
  ctx.translate(-width, -21)
  ctx.beginPath()
  ctx.roundRect(0, 0, width, 21, [6, 1, 3, 1])
  const paper = ctx.createLinearGradient(0, 0, 0, 21)
  paper.addColorStop(0, '#fff9e9')
  paper.addColorStop(1, '#d8cab0')
  ctx.fillStyle = paper
  ctx.fill()
  ctx.lineWidth = 1.2
  ctx.strokeStyle = '#28221b'
  ctx.stroke()

  const ink = '#241e19'
  const changed = '#095f93'
  const scale = Math.min(1, (width - 15) / (left + right))
  const slash = (width + (left - right) * scale) / 2
  ctx.textAlign = 'right'
  ctx.fillStyle = stats.powerChanged ? changed : ink
  ctx.fillText(stats.power, slash - 3.5, 11.5, left * scale)
  ctx.textAlign = 'left'
  ctx.fillStyle = stats.hurt ? '#a41e13' : stats.toughnessChanged ? changed : ink
  ctx.fillText(stats.toughness, slash + 3.5, 11.5, right * scale)
  ctx.beginPath()
  ctx.moveTo(slash - 2, 17)
  ctx.lineTo(slash + 2, 4)
  ctx.strokeStyle = '#756753'
  ctx.lineWidth = 1.25
  ctx.stroke()
  if (stats.hurt) {
    ctx.translate(width, 0)
    ctx.fillStyle = '#ba3225'
    ctx.fill(new Path2D('M-14 0L-6 -16L-10 0ZM-7 0L-2 -12L-4 0Z'))
  }
  ctx.restore()
}
