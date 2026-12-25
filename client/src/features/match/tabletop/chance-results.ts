import type { Chance } from '@engine/state/game-events'
import { playerLabel } from '@engine/state/gre-constants'
import { stackBox } from './connections'
import type { ById } from './dom'
import type { Scene } from './projection'

const SHOW_MS = 2600

/** The large result and the small line under it. */
export function chanceLabel(chance: Chance): [result: string, detail: string] {
  if ('won' in chance) {
    return [chance.won ? 'Won' : 'Lost', 'coin flip']
  }
  const { sides, natural, result } = chance
  const change = result - natural
  return [
    String(result),
    `d${sides}` + (change ? ` · ${natural} ${change > 0 ? '+' : '−'} ${Math.abs(change)}` : ''),
  ]
}

/** Dice and coins, shown where the player already looks: at the spell or ability that asked for them. */
export function mountChanceResults(byId: ById) {
  const field = byId('field')
  const shown = new Map<number, { el: HTMLElement; timer: number }>()

  function remove(sourceId: number) {
    const current = shown.get(sourceId)
    if (current) {
      clearTimeout(current.timer)
      current.el.remove()
      shown.delete(sourceId)
    }
  }

  /** The middle of what asked for the roll, else of the player who made it. */
  function place({ sourceId, seatId }: Chance, scene: Scene): { x: number; y: number } {
    const item = stackBox(byId, sourceId)
    if (item?.width) {
      return { x: item.x + item.width / 2, y: item.y + item.height / 2 }
    }
    const piece = field.querySelector(`[data-piece][data-instance-id="${sourceId}"]`)
    // A larger table's opponent plates exist only once it has been drawn.
    const seat =
      field.querySelector(`#opponent-${seatId}-plate`) ??
      byId(seatId === scene.viewerSeatId ? 'player' : 'opponent')
    const at = (piece?.getClientRects().length ? piece : seat).getBoundingClientRect()
    return { x: at.left + at.width / 2, y: at.top + at.height / 2 }
  }

  return {
    clear() {
      for (const id of [...shown.keys()]) {
        remove(id)
      }
    },
    show(chances: Chance[], scene: Scene) {
      for (const sourceId of new Set(chances.map((c) => c.sourceId))) {
        const own = chances.filter((c) => c.sourceId === sourceId)
        const several = own.some((c) => c.seatId !== own[0]!.seatId)
        const at = place(own[0]!, scene)
        remove(sourceId)
        const el = document.createElement('div')
        el.className = 'chance-results'
        el.setAttribute('role', 'status')
        for (const chance of own) {
          const [result, rolled] = chanceLabel(chance)
          const who =
            scene.names?.get(chance.seatId) ??
            playerLabel(chance.seatId, scene.viewerSeatId, scene.seats.length)
          const detail = several ? `${who} · ${rolled}` : rolled
          const item = document.createElement('span')
          item.className = 'chance-result'
          const value = document.createElement('b')
          value.textContent = result
          const small = document.createElement('small')
          small.textContent = detail
          if ('ignored' in chance && chance.ignored) {
            item.dataset['ignored'] = 'true'
            small.textContent = detail + ' · ignored'
          }
          item.append(value, small)
          el.append(item)
        }
        field.append(el)
        const bounds = field.getBoundingClientRect()
        const half = el.offsetWidth / 2 + 8
        const x = Math.max(half, Math.min(innerWidth - half, at.x))
        el.style.left = x - bounds.left + 'px'
        el.style.top = at.y - bounds.top + 'px'
        shown.set(sourceId, { el, timer: window.setTimeout(() => remove(sourceId), SHOW_MS) })
      }
    },
  }
}
