import { CONTACT_AT } from '@engine/state/presentation-policy'
import type { Piece, Placed, Model } from './meshes'
import type { Pose } from './layout'
import type { Strike } from './motion'
type Flight = Placed & { from: Pose; x: number; y: number; start: number; duration: number }
export function combatAnimation(
  nodes: Map<string, Piece>,
  canvas: HTMLCanvasElement,
  reduced: MediaQueryList,
  makeNode: () => Model,
  release: (node: Model) => void,
  place: (node: Placed, pose: Pose) => void,
  request: () => void,
) {
  // Keep a copy of the last visible face. A hit can remove either or both
  // participants before the next paint. Copies never participate in picking.
  const flights = new Map<number, Flight>()
  function clearCombat() {
    if (!flights.size) {
      return
    }
    for (const f of flights.values()) {
      release(f)
    }
    flights.clear()
    for (const n of nodes.values()) {
      n.group.visible = n.shadow.visible = !n.el.dataset['arriving'] && !n.base.clipped
      delete n.combatPosition
    }
    delete canvas.dataset['combat']
    request()
  }
  function strike(strikes: Strike[], delay: number, duration: number) {
    clearCombat()
    if (!nodes.size || reduced.matches) {
      return
    }
    const start = performance.now() + delay
    const pieces = new Map(Array.from(nodes.values(), (n) => [n.card.id, n]))
    const fly = (n: Piece, x: number, y: number) => {
      if (flights.has(n.card.id) || !n.face.material.map) {
        return
      }
      const copy = makeNode()
      copy.face.material.map = n.face.material.map.clone()
      copy.face.material.map.needsUpdate = true
      flights.set(n.card.id, {
        ...copy,
        base: n.base,
        unit: n.unit,
        from: n.current ?? n.base,
        x,
        y,
        start,
        duration,
      })
      for (const id of n.card.attachments ?? []) {
        const child = pieces.get(id)
        if (child) {
          fly(child, x + child.base.x - n.base.x, y + child.base.y - n.base.y)
        }
      }
    }
    // Fan a team around its destination. Keep battlefield order so the
    // attackers don't all cross paths or collapse into one card at contact.
    const groups = new Map<Strike['target'], Piece[]>()
    for (const { attacker, blockers, target } of strikes) {
      const piece = pieces.get(attacker)
      if (piece && !blockers.length) {
        const group = groups.get(target) ?? []
        group.push(piece)
        groups.set(target, group)
      }
    }
    for (const group of groups.values()) {
      group.sort((a, b) => a.base.x - b.base.x)
    }
    const bounds = canvas.getBoundingClientRect()
    for (const { attacker, blockers, target } of strikes) {
      const a = pieces.get(attacker)
      if (!a) {
        continue
      }
      if (blockers.length) {
        const defenders = blockers.map((id) => pieces.get(id)).filter((n) => n !== undefined)
        if (!defenders.length) {
          continue
        }
        const b = defenders[0]
        const x = (a.base.x + b.base.x) / 2,
          y = (a.base.y + b.base.y) / 2
        const direction = Math.sign(b.base.y - a.base.y)
        fly(a, x, y - direction * a.base.h * 0.42)
        for (const [i, n] of defenders.entries()) {
          fly(
            n,
            x + (i - (defenders.length - 1) / 2) * n.base.w * 0.8,
            y + direction * n.base.h * 0.42,
          )
        }
      } else {
        const box =
          typeof target === 'string'
            ? canvas.parentElement?.querySelector('#' + target)?.getBoundingClientRect()
            : null
        const end = box
          ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
          : typeof target === 'number'
            ? pieces.get(target)?.base
            : undefined
        if (end) {
          const group = groups.get(target)!
          const gap = Math.min(a.base.w * 0.8, (bounds.width * 0.36) / group.length)
          const span = gap * (group.length - 1)
          const centre = end.x + (group[Math.floor(group.length / 2)]!.base.x - end.x) * 0.19
          const left = Math.max(
            bounds.left + a.base.w / 2,
            Math.min(centre - span / 2, bounds.right - a.base.w / 2 - span),
          )
          fly(a, left + gap * group.indexOf(a), end.y + (a.base.y - end.y) * 0.16)
        }
      }
    }
    if (flights.size) {
      for (const n of pieces.values()) {
        if (n.kind === 'attacker' || n.kind === 'blocker') {
          n.combatPosition = n.current ?? n.base
        }
      }
      canvas.dataset['combat'] = Array.from(flights.keys()).join(',')
      request()
    }
  }

  function paintCombat(now: number) {
    if (!flights.size) {
      return
    }
    const first = flights.values().next().value!
    const t = Math.max(0, (now - first.start) / first.duration)
    if (t >= 1 || reduced.matches) {
      return clearCombat()
    }
    const inward = t < 0.55
    const u = Math.min(1, inward ? (t / 0.43) ** 2 : ((1 - t) / 0.37) ** 2)
    const arc = Math.sin(Math.PI * t)
    const hit = Math.max(0, 1 - Math.abs(t - CONTACT_AT) * 9)
    for (const n of nodes.values()) {
      if (flights.has(n.card.id)) {
        n.group.visible = n.shadow.visible = false
      } else if (n.combatPosition) {
        // Other creatures hold their lanes until the blow lands.
        const keep = Math.min(1, (1 - t) / 0.37)
        place(n, {
          ...n.base,
          x: n.base.x + (n.combatPosition.x - n.base.x) * keep,
          y: n.base.y + (n.combatPosition.y - n.base.y) * keep,
        })
      }
    }
    for (const [id, f] of flights) {
      const home =
        nodes.get('attacker/' + id) ?? nodes.get('blocker/' + id) ?? nodes.get('support/' + id)
      const p = inward ? f.from : (home?.base ?? f.from)
      const fade = home ? 1 : Math.max(0, 1 - Math.max(0, t - 0.63) / 0.37)
      const reach = !home && !inward ? 1 : u
      const direction = Math.sign(f.y - p.y)
      place(f, {
        x: p.x + (f.x - p.x) * reach,
        y: p.y + (f.y - p.y) * reach,
        z: 6 + f.base.z + arc * 48,
        pitch: direction * (arc * 0.22 - hit * 0.33),
        yaw: (p.yaw || 0) + direction * 0.055 * arc,
        fit: (1 - 0.12 * arc + 0.07 * hit) * fade,
      })
      f.face.material.color.setScalar(1 + hit * 0.85)
    }
    request()
  }

  return { flights, strike, clearCombat, paintCombat }
}
