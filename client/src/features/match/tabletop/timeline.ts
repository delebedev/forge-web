import { CONTACT_AT } from '@engine/state/presentation-policy'
import { linkTarget } from './connections'
import { showPayments } from './payment-motion'
import type { MotionFrame, Strike } from './motion'
import type { World } from './scene'
import type { Arrival } from './layout'
import type { Scene } from './projection'
import { type ById, picture } from './dom'
import { mountStackPanel } from './stack-panel'
import { mountDamageNumbers } from '../board/DamageNumbers'
import { mountChanceResults } from './chance-results'

export function createTimeline(
  byId: ById,
  {
    wide,
    silent,
    signal,
    world: currentWorld,
    reduced,
  }: {
    wide: MediaQueryList
    silent: boolean
    signal: AbortSignal
    world: () => World | undefined
    reduced: MediaQueryList
  },
) {
  const field = byId('field')
  const damage = silent ? null : mountDamageNumbers(byId('game').parentElement!, signal)
  const stackPanel = byId('stack')
  const chances = silent ? null : mountChanceResults(byId)
  const renderStack = mountStackPanel(stackPanel, wide, signal)
  let prior: Scene | undefined
  const flights = new Set<HTMLElement>()
  // Only trace a departure that had a confirmed target. Cancelling a cast
  // removes an uncommitted item and must never look like it hit a creature.
  function resolveTarget(next: Scene, ms: number, resolving: number[]) {
    const top = prior?.stack[0]
    if (
      !top ||
      stackPanel.inert ||
      !resolving.includes(top.id) ||
      next.stack.some((c) => c.id === top.id) ||
      reduced.matches
    ) {
      return
    }
    for (const arrow of prior?.links.filter((link) => link.from === top.id) ?? []) {
      const to = linkTarget(byId, arrow.to)?.getBoundingClientRect()
      const item = stackPanel.querySelector<HTMLElement>(`[data-stack-id="${top.id}"]`)
      if (!item || !to?.width) {
        continue
      }
      const from = item.getBoundingClientRect(),
        bounds = field.getBoundingClientRect()
      const zoom = Number(byId('game').dataset['zoom'] ?? 1)
      const ghost = document.createElement('div')
      ghost.className = 'resolving-card'
      ghost.setAttribute('aria-hidden', 'true')
      const face = item.querySelector<HTMLElement>('.stack-face')
      const printed = face?.offsetWidth && face.firstElementChild
      if (printed) {
        ghost.append(printed.cloneNode(true))
      } else {
        ghost.innerHTML = picture(top.source)
      }
      Object.assign(ghost.style, {
        left: (from.left - bounds.left) / zoom + 'px',
        top: (from.top - bounds.top) / zoom + 'px',
        width: from.width / zoom + 'px',
        height: from.height / zoom + 'px',
      })
      field.append(ghost)
      flights.add(ghost)
      const dx = (to.left - from.left + (to.width - from.width) / 2) / zoom,
        dy = (to.top - from.top + (to.height - from.height) / 2) / zoom
      const animation = ghost.animate(
        [
          { transform: 'none', boxShadow: '0 0 3px #9ddfff' },
          {
            transform: `translate(${dx * 0.65}px,${dy * 0.65}px) scale(0.64)`,
            boxShadow: '0 0 12px 3px #d5ffff,0 0 36px 9px #60cbff',
            offset: 0.47,
          },
          {
            boxShadow: '0 0 19px 9px #d5ffff,0 0 40px 18px #60cbff',
            transform: `translate(${dx}px,${dy}px) scale(${printed ? 0.45 : 0.78})`,
            opacity: 0.8,
            offset: 0.72,
          },
          { transform: `translate(${dx}px,${dy}px) scale(${printed ? 0.25 : 0.48})`, opacity: 0 },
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
  function announce(kind?: string, label?: string) {
    const el = byId('announcement')
    el.hidden = !label
    el.dataset['event'] = kind ?? ''
    el.textContent = label ?? ''
  }

  function clearEffects() {
    damage?.clear()
    chances?.clear()
    announce()
    prior = undefined
    for (const ghost of flights) {
      ghost.remove()
    }
    flights.clear()
    for (const change of byId('game').querySelectorAll('.life-change,.mana-flight')) {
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
      // The cursor already gave the ability its reading time on the
      // pre-result board. Never carry its face onto the result.
      if (entry.ability || stackPanel.inert) {
        stackPanel.getAnimations().forEach((animation) => animation.cancel())
        renderStack([])
        return
      }
      // Leave a non-interactive trace of an automatic resolution. A decision
      // can already be live beneath it. No input or priority is queued here.
      // Keep an in-progress entrance intact when the engine resolves in one paint.
      if (stackPanel.children.length !== 1) {
        renderStack([entry])
      }
      const item = stackPanel.firstElementChild as HTMLButtonElement
      stackPanel.dataset['past'] = 'true'
      item.disabled = true
      item.setAttribute(
        'aria-label',
        [entry.player ?? (entry.mine ? 'You' : 'Opponent'), entry.label].join(' · '),
      )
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
    const delay = next.ability ? 0 : Math.max(0, impactAt - now)
    const duration = next.ability ? timing.ability : timing.cast
    stackTop = {
      entries,
      entry: next,
      until: now + delay + duration + 170,
      key,
    }
    arrival = null
    departAt = 0
    if (!reduced.matches) {
      // A fresh ability belongs to its source. Let it light in place rather
      // than sending a second copy of the permanent across the battlefield.
      if (next.ability && !promoted) {
        stackPanel.firstElementChild!.animate(
          [
            { transform: 'scale(.94)', opacity: 0.75 },
            {
              transform: 'scale(1.015)',
              opacity: 1,
              filter: 'drop-shadow(0 0 7px var(--warm))',
              offset: 0.34,
            },
            { transform: 'none', filter: 'drop-shadow(0 0 0 transparent)' },
          ],
          { delay, duration: timing.ability * 0.7, fill: 'backwards', easing: 'ease-out' },
        )
        return
      }
      const origin = field.offsetHeight * 0.5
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
    impactAt = performance.now() + delay + duration * CONTACT_AT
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
      if (!reduced.matches && frame.hits.length) {
        const remaining = new Set(
          [...scene.attackers, ...scene.blockers, ...scene.ownSupports, ...scene.enemySupports].map(
            (c) => c.id,
          ),
        )
        damage?.show(
          { seq: scene.presentationSeq ?? 0, hints: frame.hits },
          (id) => currentWorld()?.contactRect(id),
          (id) => remaining.has(id),
        )
      }
      // Before the stack moves: a result takes the place of the spell or ability that asked for it.
      chances?.show(frame.chances, scene)
      resolveTarget(scene, frame.timing.resolve, frame.resolving)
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
      showStack(scene.stack, frame.timing)
      if (prior && frame.payments.length && !reduced.matches) {
        showPayments(byId, prior, frame.payments, frame.timing.cast)
      }
      prior = scene
    },
  }
}
