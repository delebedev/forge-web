import { previewGroups } from './effects/groups'
import type { Scene } from './projection'
import type { Gesture } from './gestures'
import { type ById } from './dom'
const piece = (byId: ById, id: number) =>
  byId('game').querySelector<HTMLElement>('[data-piece][data-id="' + id + '"]')

type Link = {
  kind: 'block' | 'attack' | 'spell' | 'cause' | 'draft' | 'attachment' | 'retained-target'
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
  return (
    playerTarget(byId, to) ??
    piece(byId, to) ??
    byId('stack').querySelector<HTMLElement>(`[data-stack-id="${to}"]`)
  )
}

function playerTarget(byId: ById, to: number) {
  const seat = byId('game').querySelector<HTMLElement>(`button[data-player-seat="${to}"]`)
  return seat?.querySelector<HTMLElement>('b') ?? seat
}

// Keep inspection out of the slot calculations for combat and stack arrows.
function drawAttachment(byId: ById, scene: Scene) {
  const svg = byId('connections')
  svg.querySelector('[data-kind=attachment]')?.remove()
  const field = byId('field')
  const source = field.hasAttribute('data-reading-focus')
    ? field.querySelector<HTMLElement>('[data-piece]:focus-visible')
    : (field.querySelector<HTMLElement>('[data-piece]:hover') ??
      field.querySelector<HTMLElement>('[data-piece]:focus-visible'))
  const link = scene.playerLinks.find((link) => link.from === Number(source?.dataset['id']))
  if (!link || !source) {
    return
  }
  const target = playerTarget(byId, link.to)?.getBoundingClientRect()
  const box = source.getBoundingClientRect()
  if (target?.width && box.width) {
    const origin = field.getBoundingClientRect()
    svg.insertAdjacentHTML(
      'beforeend',
      arrow({ ...link, kind: 'attachment' }, origin, box, target, 0, 1, false),
    )
  }
}

// Use the settled stack slot, even while the spell is flying towards it.
export function stackBox(byId: ById, id: number) {
  const stack = byId('stack')
  if (stack.inert) {
    return
  }
  const item = stack.querySelector<HTMLElement>(`[data-stack-id="${id}"]`)
  if (!item) {
    return
  }
  const box = stack.getBoundingClientRect()
  const y = box.top + item.offsetTop - stack.scrollTop
  if (!box.width || y >= box.bottom || y + item.offsetHeight <= box.top) {
    return
  }
  const top = Math.max(box.top, y)
  return new DOMRect(
    box.left + item.offsetLeft,
    top,
    item.offsetWidth,
    Math.min(box.bottom, y + item.offsetHeight) - top,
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
  stackTarget: boolean,
) {
  const { from, to, kind, own } = link
  const down = target.top + target.height / 2 > source.top + source.height / 2 ? 1 : -1
  const spell = kind === 'spell' || kind === 'cause' || kind === 'draft'
  const x = source.left - origin.left + (spell ? 0 : source.width / 2)
  const y = source.top - origin.top + source.height * (spell ? 0.5 : down > 0 ? 1 : 0)
  const spacing = Math.min(19, target.width / (count + 1))
  const u = target.left - origin.left + (stackTarget ? -3 : target.width / 2 + slot * spacing)
  const v = stackTarget
    ? target.top - origin.top + target.height / 2 + slot * spacing
    : (down > 0 ? target.top : target.bottom) - origin.top - down * 3
  const mid = (y + v) / 2
  const curve = spell ? `Q${u},${y - down * 18}` : `C${x},${mid} ${u},${mid}`
  const path = stackTarget
    ? `M${x},${y} C${x - 35},${y} ${u - 35},${v} ${u - 6},${v}`
    : `M${x},${y} ${curve} ${u},${v - down * 6}`
  const direction = stackTarget ? 'rotate(-90)' : `scale(1 ${down})`
  const tip =
    kind === 'cause'
      ? `<circle class="tip" cx="${u}" cy="${v}" r="4"/>`
      : `<path class="tip" transform="translate(${u} ${v}) ${direction}" d="M0 0 Q-2 -6 -6 -11 Q0 -7 6 -11 Q2 -6 0 0Z"/>`
  return `<g class="arrow" data-kind="${kind}" data-owner="${own ? 'own' : 'enemy'}">
    <path class="halo" d="${path}"/>
    <path class="stem" data-from="${from}" data-to="${to}" d="${path}"/>
    ${tip}
  </g>`
}

export function observeHighlights(
  byId: ById,
  signal: AbortSignal,
  current: () => Scene,
  request?: () => void,
) {
  const field = byId('field')
  function update(event: Event) {
    const scene = current()
    if (scene?.playerLinks.length) {
      field.toggleAttribute(
        'data-reading-focus',
        event.type === 'focusin' && (event.target as Element).matches('[data-piece]:focus-visible'),
      )
      drawAttachment(byId, scene)
    }
    const linked = highlightLinks(byId)
    if (previewGroups(field) || linked) {
      request?.()
    }
  }
  for (const event of ['pointerover', 'pointerleave', 'focusin', 'focusout']) {
    byId('game').addEventListener(event, update, { signal })
  }
}

/** Keep incoming and outgoing links for the exact entry being read. Returns whether a card's light changed. */
export function highlightLinks(byId: ById) {
  const stack = byId('stack')
  const focused =
    stack.querySelector<HTMLElement>('[data-stack-id]:focus-visible') ??
    stack.querySelector<HTMLElement>('[data-stack-id]:hover')
  const combatant = byId('game').querySelector<HTMLElement>(
    '[data-piece]:is(.attacking,.paired):is(:hover,:focus-visible)',
  )
  const id = focused?.dataset['stackId'] ?? combatant?.dataset['id']
  const linked = new Set<string>()
  for (const line of byId('connections').querySelectorAll<SVGElement>('.stem')) {
    const active = line.dataset['from'] === id || line.dataset['to'] === id
    const block = active && line.closest('[data-kind=block]')
    line.parentElement?.classList.toggle('subdued', !!id && !active)
    line.parentElement?.classList.toggle('lit', !!block)
    if (block) {
      linked.add(line.dataset['from']!)
      linked.add(line.dataset['to']!)
    }
  }
  let changed = false
  for (const card of byId('field').querySelectorAll<HTMLElement>(
    '[data-piece]:is(.attacking,.paired,[data-linked])',
  )) {
    const lit = linked.has(card.dataset['id']!)
    changed ||= lit !== card.hasAttribute('data-linked')
    card.toggleAttribute('data-linked', lit)
  }
  return changed
}

export function drawConnections(byId: ById, scene: Scene, pointer?: Gesture, preview = false) {
  const origin = byId('field').getBoundingClientRect()
  // Paths are measured on screen. Map them back into the scaled SVG.
  const layer = byId('links')
  if (byId('game').hasAttribute('data-magnified')) {
    layer.setAttribute('viewBox', `0 0 ${origin.width} ${origin.height}`)
  } else {
    layer.removeAttribute('viewBox')
  }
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
        (c.attackTarget ||
          scene.seats.some((s) => s.player.seatId === c.attackTargetId) ||
          (scene.phase === 'block' && c.attackTargetId === scene.viewerSeatId)) &&
        !scene.pairs.some(([, to]) => to === c.id)
      ) {
        links.push({
          kind: 'attack',
          from: c.id,
          to: c.attackTargetId === scene.viewerSeatId ? 'self' : c.attackTargetId,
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
  for (const link of scene.untapLinks) {
    links.push({ ...link, kind: 'retained-target', own: true })
  }
  // An echoed target is still editable. Keep it out of the resolution timeline.
  const prompt = scene.targetPrompt
  const source = scene.stack.find((entry) => entry.id === prompt?.source?.instanceId)
  if (source && prompt) {
    for (const candidate of prompt.candidates) {
      const to = candidate.targetInstanceId
      if (candidate.selected && !links.some((link) => link.from === source.id && link.to === to)) {
        links.push({ kind: 'draft', from: source.id, to, own: source.mine })
      }
    }
  }
  // Only confirmed targets drive the impact animation. Causes explain the trigger.
  for (const entry of scene.stack) {
    for (const cause of entry.causes) {
      links.push({ kind: 'cause', from: entry.id, to: cause.instanceId, own: entry.mine })
    }
  }
  const visible = links.flatMap((link) => {
    const source =
      link.kind === 'block' || link.kind === 'attack' || link.kind === 'retained-target'
        ? piece(byId, link.from)?.getBoundingClientRect()
        : stackBox(byId, link.from)
    const stackTarget = scene.stack.some((s) => s.id === link.to)
    const object = stackTarget ? undefined : linkTarget(byId, link.to)
    const target = stackTarget ? stackBox(byId, Number(link.to)) : object?.getBoundingClientRect()
    // The native button stays still while the miniature lifts above its slot.
    if (target && object?.matches('[data-piece].selected')) {
      target.y -= parseFloat(getComputedStyle(object).getPropertyValue('--lift')) || 0
    }
    return source?.width && target?.width ? [{ link, source, target, stackTarget }] : []
  })
  let svg = ''
  for (const entry of visible) {
    const group = visible.filter((other) => other.link.to === entry.link.to)
    const slot = group.indexOf(entry) - (group.length - 1) / 2
    svg += arrow(
      entry.link,
      origin,
      entry.source,
      entry.target,
      slot,
      group.length,
      entry.stackTarget,
    )
  }
  // Only the DOM comparison needs a drag preview. Three.js lifts the card.
  if (preview && pointer) {
    const x = pointer.startX - origin.left,
      y = pointer.startY - origin.top
    svg += `<path class="drag-guide" d="M${x},${y} L${pointer.x - origin.left},${pointer.y - origin.top}"/>`
  }
  byId('connections').innerHTML = svg
  if (scene.playerLinks.length) {
    drawAttachment(byId, scene)
  }
  byId('crossing').style.opacity = svg || pointer || scene.phase === 'done' ? '0' : '1'
  return highlightLinks(byId)
}
