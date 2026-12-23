import type { Payment } from '@engine/state/presentation-policy'
import { linkTarget, stackBox } from './connections'
import type { ById } from './dom'
import type { Scene } from './projection'

// Read the source before the tapped lands regroup, and the destination
// after mounting the stack. One glint per visible pile and spell.
export function showPayments(byId: ById, prior: Scene, payments: Payment[], duration: number) {
  const field = byId('field')
  const bounds = field.getBoundingClientRect()
  const lands = [...prior.ownLands, ...prior.enemyLands]
  const seen = new Set<string>()
  for (const { source, spell } of payments) {
    const pile = lands.find((c) => c.pileIds?.includes(source))
    const piece = linkTarget(byId, source) ?? (pile && linkTarget(byId, pile.id))
    const end = stackBox(byId, spell)
    if (!piece || !end) {
      continue
    }
    const key = piece.dataset['id'] + '/' + spell
    const start = piece.getBoundingClientRect()
    if (seen.has(key) || !start.width) {
      continue
    }
    seen.add(key)
    const spark = document.createElement('i')
    spark.className = 'mana-flight'
    spark.setAttribute('aria-hidden', 'true')
    const x = start.left + start.width / 2
    const y = start.top + start.height / 2
    const dx = end.left + end.width / 2 - x
    const dy = end.top + end.height / 2 - y
    spark.style.left = x - bounds.left + 'px'
    spark.style.top = y - bounds.top + 'px'
    const arc = Math.sign(dy || -1) * Math.min(68, start.height * 0.7)
    field.append(spark)
    const frames = Array.from({ length: 11 }, (_, i) => {
      const t = i / 10
      const lift = arc * Math.sin(t * Math.PI)
      return {
        transform: `translate(${dx * t}px,${dy * t + lift}px) scale(${1.35 - t * 0.6})`,
        opacity: i === 10 ? 0 : 1,
      }
    })
    spark.animate(frames, {
      delay: Math.min(4, seen.size) * 18,
      duration: duration * 0.8,
      easing: 'ease-in',
      fill: 'both',
    }).onfinish = () => spark.remove()
  }
}
