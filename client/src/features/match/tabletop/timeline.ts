import { linkTarget } from './connections'
import type { MotionFrame, Strike } from './motion'
import type { World } from './scene'
import type { Arrival } from './layout'
import type { Scene } from './projection'
import { type ById, picture, escape, rulesMarkup } from './dom'
export function createTimeline(
  byId: ById,
  {
    world: currentWorld,
    reduced,
  }: {
    world: () => World | undefined
    reduced: MediaQueryList
  },
) {
  const field = byId('field')
  const stackPanel = byId('stack')
  let prior: Scene | undefined
  const flights = new Set<HTMLElement>()
  // Only trace a departure that had a confirmed target. Cancelling a cast
  // removes an uncommitted item and must never look like it hit a creature.
  function resolveTarget(next: Scene, ms: number) {
    const top = prior?.stack[0]
    if (!top || next.stack.some((c) => c.id === top.id) || reduced.matches) {
      return
    }
    for (const arrow of prior?.links.filter((link) => link.from === top.id) ?? []) {
      const target = linkTarget(byId, arrow.to)
      const item = stackPanel.querySelector<HTMLElement>(`[data-stack-id="${top.id}"]`)
      if (!item || !target) {
        continue
      }
      const from = item.getBoundingClientRect(),
        to = target.getBoundingClientRect(),
        bounds = field.getBoundingClientRect()
      const ghost = document.createElement('div')
      ghost.className = 'resolving-card'
      ghost.setAttribute('aria-hidden', 'true')
      ghost.innerHTML = picture(top.source)
      Object.assign(ghost.style, {
        left: from.left - bounds.left + 'px',
        top: from.top - bounds.top + 'px',
        width: from.width + 'px',
        height: from.height + 'px',
      })
      field.append(ghost)
      flights.add(ghost)
      const dx = to.left - from.left + (to.width - from.width) / 2,
        dy = to.top - from.top + (to.height - from.height) / 2
      const animation = ghost.animate(
        [
          { transform: 'none' },
          { transform: `translate(${dx}px,${dy}px) scale(.78)`, opacity: 0.8, offset: 0.72 },
          { transform: `translate(${dx}px,${dy}px) scale(.48)`, opacity: 0 },
        ],
        { duration: ms * 0.8, easing: 'ease-out' },
      )
      animation.onfinish = () => {
        flights.delete(ghost)
        ghost.remove()
      }
    }
    if (!next.stack.length && prior?.links.some((link) => link.from === top.id)) {
      stackTop = null
      renderStack([])
    }
  }
  type Entries = Scene['stack']
  type Timing = MotionFrame['timing']
  let stackTop: { entries: Entries; entry: Entries[number]; until: number; key: string } | null =
      null,
    arrival: Arrival | null = null,
    departAt = 0,
    impactAt = 0
  function renderStack(entries: Entries) {
    stackPanel.dataset['count'] = String(entries.length)
    stackPanel.hidden = !entries.length
    stackPanel.dataset['past'] = 'false'
    stackPanel.replaceChildren()
    for (const [i, entry] of entries.entries()) {
      const el = document.createElement('button')
      const { mine, ability, label, source, owner } = entry
      el.dataset['card'] = source.name
      el.dataset['instanceId'] = String(entry.id)
      if (source.id !== entry.id) {
        el.dataset['sourceId'] = String(source.id)
      }
      el.setAttribute('aria-label', entry.caption)
      el.dataset['owner'] = mine ? 'own' : 'enemy'
      el.style.zIndex = String(entries.length - i)
      // A short keyword fits on its source. Longer instructions belong
      // to the current decision or to inspection, never over the art.
      const tag = entry.copy
        ? 'Copy'
        : entry.emblem
          ? 'Emblem'
          : ability
            ? label.length <= 11
              ? label
              : 'Ability'
            : ''
      el.innerHTML =
        ((entry.hasFace && picture(source)) || '') + (tag ? '<b>' + escape(tag) + '</b>' : '')
      const art = el.querySelector('img')
      if (art) {
        art.onerror = () => {
          el.dataset['missingArt'] = 'true'
        }
      } else {
        el.dataset['missingArt'] = 'true'
      }
      const info = document.createElement('span')
      info.className = 'stack-info'
      const position = document.createElement('small')
      const kind = entry.copy ? 'Copy' : entry.emblem ? 'Emblem' : ability ? 'Ability' : ''
      const order = i ? '#' + (i + 1) : entries.length > 1 ? 'Next of ' + entries.length : 'Next'
      position.textContent = [order, entry.seat ?? owner, kind].filter(Boolean).join(' · ')
      const name = document.createElement('span')
      name.className = 'stack-name'
      name.textContent = source.name
      info.append(position, name)
      el.append(info)
      for (const [kind, text] of [
        ['effect', entry.effect],
        ['damage', entry.damage],
        ['cause', entry.cause],
        ['target', entry.target],
      ] as const) {
        if (text) {
          const line = document.createElement('span')
          line.className = 'stack-' + kind
          line.innerHTML = rulesMarkup(text)
          el.append(line)
        }
      }
      el.dataset['stackId'] = String(entry.id)
      stackPanel.append(el)
    }
  }

  function announce(kind?: string, label?: string) {
    const el = byId('announcement')
    el.hidden = !label
    el.dataset['event'] = kind ?? ''
    el.textContent = label ?? ''
  }

  function clearEffects() {
    announce()
    prior = undefined
    for (const ghost of flights) {
      ghost.remove()
    }
    flights.clear()
    for (const change of byId('game').querySelectorAll('.life-change')) {
      change.remove()
    }
    stackPanel.getAnimations().forEach((a) => a.cancel())
    stackTop = null
    arrival = null
    departAt = impactAt = 0
    renderStack([])
    currentWorld()?.clearCombat()
    currentWorld()?.clearTransfers()
  }

  function stackKey(entries: Entries) {
    return entries
      .map((e) => [e.id, e.context, e.effect, e.source.name, e.source.art].join('|'))
      .join('/')
  }

  function showStack(entries: Entries, timing: Timing) {
    const next = entries[0]
    const now = performance.now()
    if (!next) {
      if (!stackTop) {
        return
      }
      const { entry, until } = stackTop
      stackTop = null
      // Leave a non-interactive trace of an automatic resolution. A decision
      // can already be live beneath it. No input or priority is queued here.
      // Keep an in-progress entrance intact when the engine resolves in one paint.
      if (stackPanel.children.length !== 1) {
        renderStack([entry])
      }
      const item = stackPanel.firstElementChild as HTMLButtonElement
      stackPanel.dataset['past'] = 'true'
      item.disabled = true
      item.setAttribute('aria-label', [entry.mine ? 'You' : 'Opponent', entry.label].join(' · '))
      const duration = reduced.matches ? 1 : timing.resolve * 0.55
      const delay = Math.max(0, until - now)
      departAt = now + delay + duration
      arrival = {
        id: entry.id,
        ability: entry.ability,
        start: departAt - duration * 0.45,
        duration,
      }
      const out = stackPanel.animate(
        [
          {},
          {
            transform: reduced.matches
              ? 'none'
              : 'translate(-' +
                field.offsetWidth * 0.31 +
                'px,' +
                (entry.mine ? 62 : -62) +
                'px) scale(.68)',
            opacity: 0,
          },
        ],
        { delay, duration, easing: 'ease-in', fill: 'forwards' },
      )
      out.onfinish = () => {
        if (!stackTop) {
          renderStack([])
        }
        out.cancel()
      }
      return
    }
    const promoted = stackTop?.entries.some((e) => e.id === next.id)
    const key = stackKey(entries)
    if (next.id === stackTop?.entry.id) {
      if (stackTop.key !== key) {
        renderStack(entries)
        stackTop.entries = entries
        stackTop.entry = next
        stackTop.key = key
      }
      return
    }
    stackPanel.getAnimations().forEach((a) => a.cancel())
    renderStack(entries)
    const delay = Math.max(0, impactAt - now)
    const duration = next.ability ? timing.ability : timing.cast
    stackTop = {
      entries,
      entry: next,
      until: now + delay + duration + (next.ability ? 200 : 170),
      key,
    }
    arrival = null
    departAt = 0
    if (!reduced.matches) {
      const origin = next.ability ? 32 : field.offsetHeight * 0.5
      const from = promoted
        ? 'translateY(23px) scale(.94)'
        : 'translate(-' +
          field.offsetWidth * 0.31 +
          'px,' +
          (next.mine ? origin : -origin) +
          'px) scale(.65)'
      stackPanel.firstElementChild!.animate(
        [
          { transform: from, opacity: promoted ? 1 : 0 },
          { opacity: 1, offset: 0.45 },
          { transform: 'none', opacity: 1 },
        ],
        {
          delay,
          duration: timing.cast * 0.7,
          fill: 'backwards',
          easing: 'cubic-bezier(.22,.75,.24,1)',
        },
      )
    }
  }

  function combat(strikes: Strike[], duration: number) {
    const world = currentWorld()
    if (!world || reduced.matches) {
      return
    }
    const delay = Math.max(0, departAt - performance.now())
    world.strike(strikes, delay, duration)
    impactAt = performance.now() + delay + duration * 0.7
  }
  // Use the two confirmed life totals. Damage, life gain and payments
  // all arrive through this path, including both sides of a lifelink hit.
  function lifeChange(id: string, delta: number) {
    if (!delta || reduced.matches) {
      return
    }
    const seat = byId(id)
    seat.querySelector('.life-change')?.remove()
    const label = document.createElement('span')
    label.className = 'life-change'
    label.setAttribute('aria-hidden', 'true')
    label.textContent = delta > 0 ? '+' + delta : String(delta)
    label.style.color = delta > 0 ? 'var(--available)' : 'var(--damage)'
    seat.append(label)
    const animation = label.animate(
      [
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, offset: 0.14 },
        { opacity: 1, offset: 0.68 },
        { opacity: 0, transform: 'translateY(-13px)' },
      ],
      { delay: Math.max(0, impactAt - performance.now()), duration: 1250, fill: 'both' },
    )
    animation.onfinish = () => label.remove()
  }
  return {
    announce,
    reset: clearEffects,
    sync(scene: Scene) {
      stackPanel.getAnimations().forEach((a) => a.cancel())
      prior = scene
      const [entry] = scene.stack
      stackTop = entry
        ? { entry, entries: scene.stack, until: 0, key: stackKey(scene.stack) }
        : null
      renderStack(scene.stack)
    },
    get arrival() {
      return arrival
    },
    animate(frame: MotionFrame, scene: Scene) {
      resolveTarget(scene, frame.timing.resolve)
      if (!reduced.matches && frame.transfers.length) {
        currentWorld()?.transfer(frame.transfers)
      }
      if (frame.strikes.length) {
        combat(frame.strikes, frame.timing.combat)
      }
      if (prior?.turn && scene.turn) {
        lifeChange('player', scene.human - prior.human)
        if (scene.seats.length) {
          for (const { player } of scene.seats) {
            if (player.isViewer) {
              continue
            }
            const before = prior.seats.find((s) => s.player.seatId === player.seatId)
            if (before) {
              lifeChange(
                'opponent-' + player.seatId + '-plate',
                player.lifeTotal - before.player.lifeTotal,
              )
            }
          }
        } else {
          lifeChange('opponent', scene.enemy - prior.enemy)
        }
      }
      prior = scene
      showStack(scene.stack, frame.timing)
    },
  }
}
