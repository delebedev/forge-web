import type { Scene } from './projection'
import type { Gesture } from './gestures'
import { type ById } from './dom'
const piece = (byId: ById, id: number) =>
  byId('game').querySelector<HTMLElement>('[data-piece][data-id="' + id + '"]')

type Link = {
  kind: 'block' | 'attack' | 'spell'
  from: number
  to: Scene['links'][number]['to']
  own: boolean
}

// The arrow and the departing spell must land on the same object.
export function linkTarget(byId: ById, to: Link['to']) {
  if (to === 'opponent') {
    return byId('enemy-life')
  }
  if (to === 'self') {
    return byId('human-life')
  }
  const seat = byId('game').querySelector<HTMLElement>(`button[data-player-seat="${to}"]`)
  return (
    seat ?? piece(byId, to) ?? byId('stack').querySelector<HTMLElement>(`[data-stack-id="${to}"]`)
  )
}

// Use the settled stack slot, even while the spell is flying towards it.
function sourceBox(byId: ById, link: Link) {
  if (link.kind !== 'spell') {
    return piece(byId, link.from)?.getBoundingClientRect()
  }
  const stack = byId('stack')
  const item = stack.querySelector<HTMLElement>(`[data-stack-id="${link.from}"]`)
  if (!item) {
    return
  }
  const box = stack.getBoundingClientRect()
  return new DOMRect(
    box.left + item.offsetLeft,
    box.top + item.offsetTop,
    item.offsetWidth,
    item.offsetHeight,
  )
}

// Both routes arrive perpendicular to the nearest horizontal card edge.
// The last control point sets the tangent so the tip always meets the stem.
function arrow(
  link: Link,
  origin: DOMRect,
  source: DOMRect,
  target: DOMRect,
  slot: number,
  count: number,
) {
  const { from, to, kind, own } = link
  const down = target.top + target.height / 2 > source.top + source.height / 2 ? 1 : -1
  const spell = kind === 'spell'
  const x = source.left - origin.left + (spell ? 0 : source.width / 2)
  const y = source.top - origin.top + source.height * (spell ? 0.5 : down > 0 ? 1 : 0)
  const spacing = Math.min(19, target.width / (count + 1))
  const u = target.left - origin.left + target.width / 2 + slot * spacing
  const v = (down > 0 ? target.top : target.bottom) - origin.top - down * 3
  const mid = (y + v) / 2
  const curve = spell ? `Q${u},${y - down * 18}` : `C${x},${mid} ${u},${mid}`
  const path = `M${x},${y} ${curve} ${u},${v - down * 6}`
  return `<g class="arrow" data-kind="${kind}" data-owner="${own ? 'own' : 'enemy'}">
    <path class="halo" d="${path}"/>
    <path class="stem" data-from="${from}" data-to="${to}" d="${path}"/>
    <path class="tip" transform="translate(${u} ${v}) scale(1 ${down})" d="M0 0 Q-2 -6 -6 -11 Q0 -7 6 -11 Q2 -6 0 0Z"/>
  </g>`
}

export function drawConnections(byId: ById, scene: Scene, pointer?: Gesture, preview = false) {
  const origin = byId('field').getBoundingClientRect()
  const links: Link[] = []
  for (const [from, to] of scene.pairs) {
    links.push({ kind: 'block', from, to, own: scene.blockers.some((c) => c.id === from) })
  }
  // A choice of defenders needs a destination even before combat is submitted.
  if (scene.phase === 'attack') {
    for (const a of scene.attackOptions) {
      if (
        a.selected &&
        a.to &&
        (a.to !== 'opponent' ||
          scene.attackOptions.some((o) => o.from === a.from && o.to !== 'opponent'))
      ) {
        links.push({ kind: 'attack', from: a.from, to: a.to, own: true })
      }
    }
  } else {
    for (const c of [...scene.attackers, ...scene.blockers]) {
      if (
        c.attacking &&
        c.attackTargetId &&
        (c.attackTarget || scene.seats.some((s) => s.player.seatId === c.attackTargetId)) &&
        !scene.pairs.some(([, to]) => to === c.id)
      ) {
        links.push({
          kind: 'attack',
          from: c.id,
          to: c.attackTargetId,
          own: scene.blockers.includes(c),
        })
      }
    }
  }
  for (const { from, to } of scene.links) {
    const spell = scene.stack.find((s) => s.id === from)
    if (spell) {
      links.push({ kind: 'spell', from, to, own: spell.mine })
    }
  }
  const visible = links.flatMap((link) => {
    const source = sourceBox(byId, link),
      target = linkTarget(byId, link.to)?.getBoundingClientRect()
    return source && target ? [{ link, source, target }] : []
  })
  let svg = ''
  for (const entry of visible) {
    const group = visible.filter((other) => other.link.to === entry.link.to)
    const slot = group.indexOf(entry) - (group.length - 1) / 2
    svg += arrow(entry.link, origin, entry.source, entry.target, slot, group.length)
  }
  // Only the DOM comparison needs a drag preview. Three.js lifts the card.
  if (preview && pointer) {
    const x = pointer.startX - origin.left,
      y = pointer.startY - origin.top
    svg += `<path class="drag-guide" d="M${x},${y} L${pointer.x - origin.left},${pointer.y - origin.top}"/>`
  }
  byId('connections').innerHTML = svg
  byId('crossing').style.opacity = svg || pointer || scene.phase === 'done' ? '0' : '1'
}
