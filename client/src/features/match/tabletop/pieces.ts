import { actionTuples } from '@shared/cards/action-tuples'
import { cardPicture } from '@shared/cards/card-picture'
import { creatureValues, modificationLabel } from '@shared/cards/creature-values'
import { changedCost, handFace, type Card } from './cards'
import type { Scene } from './projection'
import { type ById, icon, picture, escape, rulesMarkup } from './dom'
import { heldWidth } from './layout'

export const stats = (c: Card) => (c.power == null ? '' : c.power + '/' + c.toughness)
export function counterLabels(card: Card) {
  return (card.counters ?? []).map(
    (c) => c.count + ' ' + c.name + (c.count === 1 ? ' counter' : ' counters'),
  )
}
export const allCards = (scene: Scene) => [
  ...scene.effects.map((effect) => effect.card),
  ...[
    ...scene.attackers,
    ...scene.blockers,
    ...scene.enemySupports,
    ...scene.ownSupports,
    ...scene.enemyLands,
    ...scene.ownLands,
  ].flatMap((c) => [c, ...(c.held ?? [])]),
  ...scene.hand,
  ...(scene.outside ?? []),
  ...scene.knownHand,
  ...scene.enemyCommand,
  ...[scene.ownDetails, scene.enemyDetails].flatMap((d) => [...d.top, ...d.dungeon]),
]
export const optionsFor = (scene: Pick<Scene, 'phase' | 'attackOptions' | 'legal'>, id: number) =>
  scene.phase === 'attack'
    ? scene.attackOptions.flatMap((o) => (o.from === id && typeof o.to === 'number' ? [o.to] : []))
    : scene.legal.filter(([from]) => from === id).map(([, to]) => to)

export function requiresMenu(scene: Scene, card: Card, count: number) {
  return (
    count > 1 ||
    (count === 1 &&
      card.face.layout === 'planeswalker' &&
      [...scene.ownSupports, ...scene.blockers].some((c) => c.id === card.id))
  )
}

export function markTarget(el: HTMLElement, scene: Scene, id: number) {
  const target = scene.targetPrompt?.candidates.find(
    (c) => !c.isPlayer && c.targetInstanceId === id,
  )
  if (target?.highlight != null) {
    el.dataset['targetHighlight'] = String(target.highlight)
  } else {
    delete el.dataset['targetHighlight']
  }
  if (target) {
    el.dataset['targetIndex'] = String(target.targetIdx)
  } else {
    delete el.dataset['targetIndex']
  }
}

function markDecision(el: HTMLElement, scene: Scene, id: number) {
  markTarget(el, scene, id)
  const defenders = scene.attackOptions.filter((a) => a.from === id)
  const player = defenders.find((a) => a.to === 'opponent')
  if (player) {
    el.dataset['recipient'] = player.key
  } else {
    delete el.dataset['recipient']
  }
  if (defenders.length > 1) {
    el.dataset['defenders'] = 'multiple'
  } else {
    delete el.dataset['defenders']
  }
  const block = scene.pairs.find(([from]) => from === id)
  if (block) {
    el.dataset['blocking'] = String(block[1])
  } else {
    delete el.dataset['blocking']
  }
  if (scene.phase === 'select' && scene.playable.includes(id)) {
    el.dataset['choiceId'] = String(id)
  } else {
    delete el.dataset['choiceId']
  }
  const group = scene.bottomGroups
  const candidate = group?.groupCandidates.find((c) => c.instanceId === id)
  const destination = group?.groupSpecs.find((g) => g.index === candidate?.selectedGroup)
  if (destination && group) {
    el.dataset['groupZoneType'] = String(destination.zoneType)
    el.dataset['groupSubZoneType'] = String(destination.subZoneType)
    el.dataset['groupOptions'] = group.groupSpecs
      .map((g) => g.zoneType + '/' + g.subZoneType)
      .join(' ')
  } else {
    delete el.dataset['groupZoneType']
    delete el.dataset['groupSubZoneType']
    delete el.dataset['groupOptions']
  }
}

// The printed faces of these zones carry their origin in the frame (effects/regalia.css).
const framedOrigins = ['Command zone', 'Graveyard', 'Exile']

export function originCaption(dom: boolean, card: Pick<Card, 'zone' | 'outsideOffer' | 'view'>) {
  const offer = card.outsideOffer
  if (card.zone === 'Companion') {
    return '<span class="origin">To hand · ' + rulesMarkup(offer?.cost || '{3}') + '</span>'
  }
  if (!card.view.faceDown || !offer) {
    return card.zone && (dom || !framedOrigins.includes(card.zone))
      ? '<span class="origin">' + escape(card.zone) + '</span>'
      : ''
  }
  // A concealed face has no visible name or mana row.
  return (
    '<span class="origin">' +
    rulesMarkup(offer.cost) +
    '<strong>' +
    escape(offer.name) +
    '</strong></span>'
  )
}

function tile(dom: boolean, card: Card, kind: string, index: number, length: number) {
  const label = [
    card.name,
    stats(card),
    card.zone,
    card.value != null
      ? (card.face.layout === 'planeswalker' ? 'Loyalty ' : 'Defense ') + card.value
      : '',
    ...(card.modifiers ?? []).map((m) => [m.name, m.text].filter(Boolean).join(' · ')),
    card.heldBy ? 'exiled' : '',
    card.phasedOut ? 'phased out' : '',
    card.attackTarget ? 'Attacking ' + card.attackTarget : '',
    card.tax ? 'Commander tax +' + card.tax : '',
    changedCost(card) ? 'Costs ' + changedCost(card) : '',
    card.identity,
    ...card.doors.map((d) => d.name + (d.unlocked ? ' unlocked' : ' locked')),
    ...(kind === 'support' || (/\bland\b/i.test(card.type) && /\bcreature\b/i.test(card.type))
      ? [card.type]
      : []),
    ...card.keywords,
    ...(card.restrictions ?? []),
    ...counterLabels(card),
    card.tapped ? 'tapped' : '',
    card.sick ? 'summoning sickness' : '',
    card.pile > 1 ? card.pile + (kind === 'land' ? ' lands' : ' tokens') : '',
    card.damage ? card.damage + ' damage' : '',
    modificationLabel(card.view.modifiedStats),
  ]
    .filter(Boolean)
    .join(', ')
  const choice = kind === 'choice'
  const hand = kind === 'hand'
  const offset = index - (length - 1) / 2
  const classes = [card.tapped && 'tapped', card.sick && 'sick'].filter(Boolean).join(' ')
  const style = [
    hand && '--index:' + offset + ';--arc:' + offset ** 2 * 3,
    // Only a session recording, which has no canvas, paints this printed face.
    !dom && card.art && '--print:url("' + cardPicture(card.view.artwork?.imageUrl ?? '') + '")',
  ]
    .filter(Boolean)
    .join(';')
  // Canvas text has no accessibility tree. Put the painted face's text
  // in the actual button and use it as its accessible name.
  const identity =
    escape(card.name) +
    (stats(card) ? ', <span data-pt="' + stats(card) + '">' + stats(card) + '</span>' : '')
  const details = !dom
    ? '<span class="card-label">' +
      identity +
      escape(label.slice([card.name, stats(card)].filter(Boolean).join(', ').length)) +
      '</span>'
    : hand
      ? '<span class="face"></span>'
      : '<span class="tile">' +
        picture(card) +
        '<em>' +
        escape(
          card.doors.length
            ? card.doors.map((d) => (d.unlocked ? 'Open' : 'Locked')).join(' / ')
            : card.name,
        ) +
        '</em>' +
        (card.pile > 1 ? '<small>×' + card.pile + '</small>' : '') +
        (card.tapped ? icon('tap') : '') +
        '</span>'
  const values = !hand && creatureValues(stats(card), card.view.modifiedStats, card.damage)
  const pt =
    dom && values
      ? '<b class="stats" aria-label="' +
        escape(values.label) +
        '"><span class="' +
        (values.powerChanged ? 'changed' : '') +
        '">' +
        values.power +
        '</span>/<span class="' +
        (values.hurt ? 'hurt' : values.toughnessChanged ? 'changed' : '') +
        '">' +
        values.toughness +
        '</span></b>'
      : ''
  return (
    '<button class="' +
    classes +
    '" ' +
    (choice ? 'data-choice' : 'data-piece="' + kind + '"') +
    (choice
      ? ''
      : ' data-instance-id="' +
        card.id +
        '" data-card="' +
        escape(card.name) +
        '" data-controller-seat="' +
        card.controller +
        '" data-tapped="' +
        card.tapped +
        '"' +
        (card.attachedTo ? ' data-attached-to="' + card.attachedTo + '"' : '') +
        (card.heldBy ? ' data-held-by="' + card.heldBy + '"' : '') +
        (card.phasedOut ? ' data-phased-out="true"' : '') +
        (card.pile > 1 ? ' data-pile-count="' + card.pile + '"' : '') +
        (dom && stats(card) ? ' data-pt="' + stats(card) + '"' : '')) +
    (card.flying ? ' data-flying' : '') +
    (card.view.modifiedStats ? ' data-modified-stats="' + card.view.modifiedStats + '"' : '') +
    (values && card.damage ? ' data-remaining-toughness="' + values.toughness + '"' : '') +
    (card.zone ? ' data-origin="' + escape(card.zone) + '"' : '') +
    (card.value != null ? ' data-counter-count="' + card.value + '"' : '') +
    (card.pile > 1 ? ' data-count="' + card.pile + '"' : '') +
    ' data-id="' +
    card.id +
    '"' +
    (dom ? ' data-description="' + escape(label) + '" aria-label="' + escape(label) + '"' : '') +
    (style ? ' style="' + escape(style) + '"' : '') +
    '>' +
    details +
    originCaption(dom, card) +
    pt +
    '</button>'
  )
}

type Focus = {
  team?: number[] | undefined
  selected: number | null
  looking: boolean
  reach: boolean
  assignedChoice: boolean
}

// Keep every identity, even while the player sees only the top land.
// The renderer and inspectors share the index of the displayed position.
export function createPieces(
  byId: ById,
  refresh: () => void,
  renderHand: (host: HTMLElement, card: Card) => () => void,
  fallback: boolean,
) {
  const index = new Map<number, Card>()
  function find(id: number) {
    const card = index.get(id)
    if (!card) {
      throw Error('No visible card for ' + id)
    }
    return card
  }
  let handRoots: (() => void)[] = []
  let handFaceKeys: string[] = []
  let priorRows = new WeakMap<HTMLElement, string>()
  const expanded = new Set<string>()
  // Open attackable piles by default. Grouping is an explicit choice for
  // this declaration. A target request has already separated its candidates.
  let groupForAttack = false
  function pileRow(
    id: string,
    cards: Card[],
    kind: 'attacker' | 'blocker' | 'land',
    attack = false,
  ) {
    const container = byId(id)
    const lands = kind === 'land'
    const toggle = byId(id + (lands ? '-toggle' : '-tokens'))
    const open = attack ? !groupForAttack : expanded.has(id)
    const lane = container.getAttribute('aria-label') ?? ''
    const label = lands
      ? (open ? 'Group ' : 'Expand ') + lane.toLowerCase()
      : (open ? 'Group tokens' : 'Split tokens') + ' · ' + lane
    toggle.hidden = !cards.some((c) => c.pile > 1)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.setAttribute('aria-label', label)
    toggle.onclick = () => {
      if (attack) {
        groupForAttack = open
      } else if (open) {
        expanded.delete(id)
      } else {
        expanded.add(id)
      }
      pileRow(id, cards, kind, attack)
      refresh()
    }
    const visible = open
      ? cards.map((c) => (c.pile === 1 ? c : { ...c, pile: 1, pileIds: undefined }))
      : cards.filter((c) => c.pile !== 0)
    for (const card of visible) {
      index.set(card.id, card)
    }
    if (lands) {
      container.style.setProperty(
        '--tiles',
        String(visible.reduce((n, c) => n + 1 + heldWidth(c), 0)),
      )
      const tapped = cards.filter((c) => c.tapped).length
      container.setAttribute(
        'aria-description',
        tapped + ' tapped land' + (tapped === 1 ? '' : 's'),
      )
    } else {
      toggle.title = label
      toggle.textContent = open ? 'Group' : 'Split'
    }
    row(id, visible, kind)
  }

  function row(id: string, cards: Card[], kind: string, composed = fallback) {
    const container = byId(id)
    // One independent button per object. A validated attachment tree is
    // laid out back to front in the host's lane, including nested Auras.
    function group(c: Card, i: number, role: string): string {
      const under = (c.attachments ?? [])
        .map((child, j) => group(find(child), j, 'attachment'))
        .join('')
      return under + tile(composed, c, role, i, cards.length)
    }
    if (kind === 'support') {
      const slots = cards.reduce(
        (n, c) => n + heldWidth(c) + (c.attachedTo ? 0 : c.face.layout === 'battle' ? 1.45 : 1),
        0,
      )
      container.style.setProperty('--slots', String(slots || 1))
    }
    const tiles = cards.map((c, i) => {
      if (kind === 'hand' || kind === 'choice') {
        return tile(composed, c, kind, i, cards.length)
      }
      if (c.attachedTo && index.get(c.attachedTo)?.attachments?.includes(c.id)) {
        return ''
      }
      return group(c, i, kind)
    })
    const count = cards.filter((c) => !c.zone).length
    const html =
      kind === 'hand'
        ? '<span role="region" aria-label="Your hand: ' +
          count +
          (count === 1 ? ' card' : ' cards') +
          '" data-owner="self" data-zone="hand" data-count="' +
          count +
          '">' +
          tiles.slice(0, count).join('') +
          '</span>' +
          (count === cards.length
            ? ''
            : '<span role="region" aria-label="Cards outside your hand">' +
              tiles
                .slice(count)
                .map(
                  (face, i) =>
                    '<span data-non-hand-action data-source-zone="' +
                    cards[count + i].zoneType +
                    '">' +
                    face +
                    '</span>',
                )
                .join('') +
              '</span>')
        : tiles.join('')
    if (priorRows.get(container) !== html) {
      if (kind === 'hand') {
        handRoots.forEach((dispose) => dispose())
        handFaceKeys = []
        handRoots = []
      }
      container.innerHTML = html
      priorRows.set(container, html)
    }
    if (composed && kind === 'hand') {
      const slots = container.querySelectorAll<HTMLElement>('.face')
      cards.forEach((card, i) => {
        const face = handFace(card)
        const key = JSON.stringify(face)
        if (handFaceKeys[i] === key) {
          return
        }
        // Linked-face metadata can arrive after the button has focus.
        let slot = slots[i]
        if (handRoots[i]) {
          handRoots[i]()
          const fresh = slot.cloneNode(false) as HTMLElement
          slot.replaceWith(fresh)
          slot = fresh
        }
        handRoots[i] = renderHand(slot, { ...card, face })
        handFaceKeys[i] = key
      })
    }
  }

  function reset() {
    expanded.clear()
    groupForAttack = false
    index.clear()
    handRoots.forEach((dispose) => dispose())
    handRoots = []
    priorRows = new WeakMap()
    for (const id of ['lands', 'far']) {
      byId(id + '-toggle').onclick = null
    }
  }
  function render(scene: Scene) {
    if (scene.phase !== 'attack') {
      groupForAttack = false
    }
    index.clear()
    for (const card of allCards(scene)) {
      index.set(card.id, card)
    }
    // With two seats the protector of a Siege is unambiguous. With more
    // players, keep each permanent among its controller's cards.
    const opponents = scene.seats.filter((s) => !s.player.isViewer)
    function supports(local: Card[], opposite: Card[]) {
      return opponents.length
        ? local
        : [...opposite.filter((c) => c.siege), ...local.filter((c) => !c.siege)]
    }
    row('own-supports', supports(scene.ownSupports, scene.enemySupports), 'support')
    pileRow('far', opponents.length ? [] : scene.enemyLands, 'land')
    row(
      'enemy-supports',
      opponents.length ? [] : supports(scene.enemySupports, scene.ownSupports),
      'support',
    )
    pileRow('attackers', opponents.length ? [] : scene.attackers, 'attacker')
    for (const { player } of opponents) {
      const prefix = 'opponent-' + player.seatId + '-'
      const controlled = (c: Card) => c.controller === player.seatId
      pileRow(prefix + 'lands', scene.enemyLands.filter(controlled), 'land')
      row(prefix + 'supports', scene.enemySupports.filter(controlled), 'support')
      pileRow(prefix + 'creatures', scene.attackers.filter(controlled), 'attacker')
    }
    pileRow('blockers', scene.blockers, 'blocker', scene.phase === 'attack')
    pileRow('lands', scene.ownLands, 'land')
    row(
      'hand',
      scene.phase === 'bottom' || scene.phase === 'mulligan'
        ? scene.hand
        : [...scene.hand, ...(scene.outside ?? [])],
      'hand',
      fallback || scene.phase === 'bottom' || scene.phase === 'mulligan',
    )
  }
  function mark(scene: Scene, { selected, team, looking, reach, assignedChoice }: Focus) {
    const possible =
      scene.phase === 'bottom'
        ? []
        : selected == null
          ? [
              ...scene.targets,
              ...scene.playable,
              ...(scene.attackable ?? []),
              ...(scene.phase === 'block' ? scene.legal.map(([from]) => from) : []),
            ]
          : optionsFor(scene, selected)
    for (const el of byId('game').querySelectorAll<HTMLElement>('[data-piece]')) {
      const id = Number(el.dataset['id'])
      el.classList.toggle(
        'possible',
        !looking &&
          (possible.includes(id) ||
            (scene.phase === 'bottom' && scene.playable.includes(id)) ||
            scene.manaHints.includes(id)),
      )
      el.classList.toggle(
        'selected',
        selected === id ||
          !!team?.includes(id) ||
          !!scene.selected?.includes(id) ||
          !!scene.attacking?.includes(id),
      )
      const actions = scene.actions.filter((a) => a.id === id).map((a) => a.action)
      const card = find(id)
      markDecision(el, scene, id)
      if (!looking && !scene.readOnly && requiresMenu(scene, card, actions.length)) {
        el.setAttribute('aria-haspopup', 'dialog')
      } else {
        el.removeAttribute('aria-haspopup')
      }
      el.dataset['controllerSeat'] = String(card.controller)
      el.dataset['controller'] = card.controller === scene.viewerSeatId ? 'self' : 'opponent'
      if (el.dataset['piece'] === 'hand') {
        const name =
          actions.length === 1
            ? actions[0].label
            : actions.length > 1
              ? 'Choose an action for ' + card.name
              : card.zone
                ? card.name + ' from ' + (scene.names ? card.zone : card.zone.toLowerCase())
                : card.name
        el.setAttribute(
          'aria-label',
          changedCost(card) ? name + ', costs ' + changedCost(card) : name,
        )
        if (scene.phase === 'done') {
          el.setAttribute('aria-disabled', 'true')
        } else {
          el.removeAttribute('aria-disabled')
        }
        const description = [
          card.zone && !actions.length && 'Inspect only',
          card.tax && 'Commander tax +' + card.tax,
        ]
          .filter(Boolean)
          .join(', ')
        if (description) {
          el.setAttribute('aria-description', description)
        } else {
          el.removeAttribute('aria-description')
        }
      }
      if (el.dataset['piece'] !== 'hand') {
        const blockers = scene.pairs
          .filter(([, to]) => to === id)
          .map(([from]) => index.get(from)?.name)
          .filter(Boolean)
        const attackers = scene.pairs
          .filter(([from]) => from === id)
          .map(([, to]) => index.get(to)?.name)
          .filter(Boolean)
        const inbound = [...scene.attackers, ...scene.blockers].filter(
          (c) => c.attackTargetId === id,
        )
        const unblocked = scene.phase === 'block' && card.attacking && !blockers.length
        el.toggleAttribute('data-unblocked', unblocked)
        const blocks = inbound.length
          ? 'Attacked by ' +
            inbound.length +
            ' creature' +
            (inbound.length === 1 ? '' : 's') +
            ' · ' +
            inbound.map((c) => c.name).join(', ')
          : blockers.length
            ? 'Blocked by ' + blockers.join(', ')
            : attackers.length
              ? 'Blocking ' + attackers.join(', ')
              : unblocked
                ? 'Unblocked'
                : ''
        const requirement = scene.requirements.get(id)
        if (requirement) {
          el.dataset['requirement'] = requirement.met ? 'met' : 'unmet'
          el.dataset['requirementLabel'] = requirement.label
        } else {
          delete el.dataset['requirement']
          delete el.dataset['requirementLabel']
        }
        const combat = [
          requirement && requirement.text.replace(/^m/, 'M'),
          card.attackTarget && 'Attacks ' + card.attackTarget,
          blocks,
        ]
          .filter(Boolean)
          .join(' · ')
        if (!looking && actions.length) {
          el.setAttribute(
            'aria-label',
            (actions.length === 1 ? actions[0].label : 'Choose an action for ' + card.name) +
              (card.view.ringBearer ? ', Ring-bearer' : ''),
          )
          el.setAttribute(
            'aria-description',
            [
              combat,
              scene.manaHints.includes(id) ? 'Tap for mana' : '',
              el.textContent || card.name,
            ]
              .filter(Boolean)
              .join(' · '),
          )
        } else {
          if (!fallback) {
            el.removeAttribute('aria-label')
          } else {
            el.setAttribute('aria-label', el.dataset['description'] ?? card.name)
          }
          if (combat) {
            el.setAttribute('aria-description', combat)
          } else {
            el.removeAttribute('aria-description')
          }
        }
      }
      if (!looking && !scene.readOnly && actions.length) {
        el.dataset['actionTypes'] = actions.map((a) => a.actionType).join(' ')
        el.dataset['actionTuples'] = actionTuples(actions)
      } else {
        delete el.dataset['actionTypes']
        delete el.dataset['actionTuples']
      }
      const selectable = ['bottom', 'select', 'attack', 'block', 'target'].includes(scene.phase)
      if (
        !card.phasedOut &&
        selectable &&
        (possible.includes(id) ||
          el.classList.contains('selected') ||
          scene.legal.some(([from]) => from === id))
      ) {
        el.setAttribute('aria-pressed', String(el.classList.contains('selected')))
      } else {
        el.removeAttribute('aria-pressed')
      }

      el.classList.toggle('source', !!scene.manaSources?.includes(id))
      el.classList.toggle('attacking', !!find(id)?.attacking || !!scene.attacking?.includes(id))
      el.classList.toggle(
        'paired',
        scene.pairs.some((pair) => pair.includes(id)),
      )
    }
    byId('blockers-tokens').toggleAttribute('disabled', !!(scene.busy || selected != null))
    const near = scene.phase === 'block' && selected != null && reach && !looking
    byId('hand').hidden = near || assignedChoice
    byId('choices').hidden = !near
    if (near) {
      row(
        'choices',
        scene.attackers.filter((c) => possible.includes(c.id)),
        'choice',
      )
    } else {
      row('choices', [], 'choice')
    }
  }
  return { render, mark, reset, find, lookup: (id: number) => index.get(id) }
}
