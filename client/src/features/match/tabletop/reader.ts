import { actionTitle } from '@engine/state/gre-action-label'
import { artCropUrl } from '@shared/cards/scryfall'
import type { EffectSource } from '@engine/state/gre-view-types'
import { type Card, exileLabel } from './cards'
import { opponentName, seatName, type Scene, type ZonePile } from './projection'
import { type ById, rulesMarkup } from './dom'
import { stats, counterLabels } from './pieces'
import { mayAttack } from './attack-hint'

export function controllerText(
  m: Pick<Card['modifiers'][number], 'mine' | 'controller' | 'held'>,
  names?: Scene['names'],
) {
  if (m.held) {
    return 'Exiled'
  }
  const name = names?.get(m.controller)
  return m.mine && !name ? 'You control' : (name ?? 'Opponent') + ' controls'
}

export function sourceNotes(card: Card, hover?: Pick<Scene, 'names' | 'playerLinks'>) {
  const v = card.view
  if (v.faceDown) {
    return []
  }
  const notes = new Map<number, EffectSource>()
  function add(source: EffectSource, text: string) {
    if (!hover && card.modifiers?.some((m) => m.source === source.instanceId)) {
      return
    }
    const prior = notes.get(source.instanceId)
    notes.set(source.instanceId, { ...source, text: prior?.text ? prior.text + ' ' + text : text })
  }
  const prohibitions = new Map(
    v.activationRestrictions?.map(({ source }) => [source.instanceId, source]),
  )
  for (const source of prohibitions.values()) {
    add(source, 'Prevents activation.')
  }
  if (v.abilityLoss) {
    add(v.abilityLoss, 'Removes printed abilities.')
  }
  for (const source of v.statSources ?? []) {
    add(
      source,
      source.text && source.text.length <= 120 ? source.text : 'Changes power or toughness.',
    )
  }
  const elements = [...notes.values()].map((source) => modifierNote(source))
  if (hover) {
    const link = hover.playerLinks.find((link) => link.from === card.id)
    if (link) {
      const note = modifierNote({ instanceId: card.id, name: link.label })
      note.dataset['playerLink'] = String(link.to)
      elements.push(note)
    }
    for (const m of card.modifiers ?? []) {
      if (!notes.has(m.source)) {
        elements.push(modifierNote(m, hover.names))
      }
    }
  }
  return elements
}

export function modifierNote(m: Card['modifiers'][number] | EffectSource, names?: Scene['names']) {
  const note = document.createElement('span')
  note.className = 'modifier-note'
  if (m.imageUrl) {
    const image = document.createElement('img')
    image.alt = ''
    image.src = artCropUrl(m.imageUrl)
    image.onerror = () => image.remove()
    note.append(image)
  }
  const source = document.createElement('strong')
  source.textContent = m.name
  if ('controller' in m) {
    const controller = document.createElement('span')
    controller.textContent = controllerText(m, names)
    source.append(controller)
  }
  note.append(source)
  if (m.text) {
    const description = document.createElement('span')
    description.textContent = m.text
    note.append(description)
  }
  if ('warning' in m && m.warning) {
    note.dataset['warning'] = 'true'
  }
  return note
}

// Inspection belongs to the current decision.
// A metadata refresh can leave it open. The zones drawer can follow live play.
export function createReader(
  byId: ById,
  current: () => Scene,
  lookup: (id: number) => Card | undefined,
  render: (host: HTMLElement, card: Card) => () => void,
  toCombat: () => void = () => {},
) {
  const inspect = byId('inspect')
  let clearInspection: (() => void) | null = null
  byId('back-to-game').onclick = () => byId('zones').close()
  function showZones(seat: 'own' | 'enemy', known = false, pile?: ZonePile) {
    const dialog = byId('zones')
    dialog.dataset['seat'] = seat
    dialog.toggleAttribute('data-known', known)
    if (pile) {
      dialog.dataset['pile'] = pile.key
    } else {
      delete dialog.dataset['pile']
    }
    byId('zone-title').textContent = pile
      ? pile.own && !current().spectator
        ? 'Your ' + pile.name.toLowerCase()
        : pile.owner + ' · ' + pile.name
      : known
        ? (current().names?.size ? opponentName(current()) + '’s known' : 'Known opponent') +
          ' hand — ' +
          current().knownHand.length
        : seat === 'own'
          ? 'Your zones'
          : opponentName(current()) + ' zones'
    if (!dialog.open) {
      if (current().spectator) {
        dialog.show()
      } else {
        dialog.showModal()
      }
    }
    dialog.scrollTop = 0
    byId('pile-view').scrollTop = 0
  }

  function cardLink(card: Card, prefix: string) {
    const link = document.createElement('button')
    link.textContent = prefix + card.name
    link.onclick = () => showCard(card)
    return link
  }
  function showCard(card: Card, context?: string) {
    const scene = current()
    const blocking = scene.pairs
      .filter(([from]) => from === card.id)
      .map(([, id]) => lookup(id)?.name ?? 'an attacker')
    const defenders = scene.pairs
      .filter(([, id]) => id === card.id)
      .map(([id]) => lookup(id)?.name)
      .filter(Boolean)
    const yours = [...scene.blockers, ...scene.ownSupports, ...scene.ownLands].some(
      (c) => c.id === card.id,
    )
    const theirs = [...scene.attackers, ...scene.enemySupports, ...scene.enemyLands].some(
      (c) => c.id === card.id,
    )
    const controller = scene.seats.find((s) => s.player.seatId === card.controller)
    const details = [
      context,
      card.zone,
      card.siege && !scene.seats.length && (yours || theirs)
        ? yours
          ? opponentName(scene) + ' protects'
          : 'You protect'
        : '',
      card.identity,
      yours
        ? 'You control'
        : theirs
          ? (controller ? seatName(controller) : opponentName(scene)) + ' controls'
          : '',
      ...(yours || theirs
        ? card.keywords.filter((k) => !card.help?.some((h) => h.keyword === k))
        : []),
      ...(card.restrictions ?? []),
      ...card.links.map(exileLabel),
      card.outsideOffer &&
        [card.outsideOffer.label, card.outsideOffer.cost].filter(Boolean).join(' · '),
      card.tax ? 'Commander tax +' + card.tax : '',
      card.tapped ? 'Tapped' : '',
      card.sick ? 'Summoning sickness' : '',
      ...counterLabels(card),
      card.attackTarget ? 'Attacking ' + card.attackTarget : '',
      scene.playerLinks.find((link) => link.from === card.id)?.label,
      card.damage ? stats(card) + ' · ' + card.damage + ' damage marked' : '',
      defenders.length ? 'Blocked by ' + defenders.join(', ') : '',
      blocking.length ? 'Blocking ' + blocking.join(', ') : '',
    ].filter(Boolean)
    clearInspection?.()
    byId('detail').innerHTML =
      '<div class="reading"></div><p>' + rulesMarkup(details.join(' · ')) + '</p>'
    const host = byId('detail').firstElementChild as HTMLElement
    clearInspection = render(host, card)
    byId('detail').append(...sourceNotes(card))
    byId('dismiss').textContent = byId('zones').open
      ? byId('zones').dataset['pile']
        ? 'Back to pile'
        : 'Back to zones'
      : 'Return to table'
    for (const id of [card.heldBy, card.attachedTo, ...(card.attachments ?? [])]) {
      const related = id && lookup(id)
      if (!related) {
        continue
      }
      const button = cardLink(
        related,
        id === card.heldBy
          ? 'Exiled by '
          : id === card.attachedTo
            ? 'Attached to '
            : 'Attachment · ',
      )
      const effect = card.modifiers?.find((m) => m.source === id)
      if (effect) {
        button.replaceChildren(modifierNote(effect, scene.names))
      }
      byId('detail').append(button)
    }
    if (mayAttack(scene, card)) {
      const go = document.createElement('button')
      go.id = 'to-combat'
      go.textContent = 'Go to combat'
      go.onclick = () => {
        inspect.close()
        toCombat()
      }
      byId('detail').append(go)
    }
    if (!inspect.open) {
      inspect.showModal()
    }
    inspect.scrollTop = 0
    byId('detail').scrollTop = 0
  }
  inspect.onclose = () => {
    // A queued close from the last card can arrive after another one opened.
    if (inspect.open) {
      return
    }
    clearInspection?.()
    clearInspection = null
  }
  byId('dismiss').onclick = () => inspect.close()

  function bindDismiss(phone: MediaQueryList) {
    for (const modal of [inspect, byId('zones')]) {
      modal.addEventListener('click', (event) => {
        if (event.target === modal) {
          const box = modal.getBoundingClientRect()
          if (
            (modal === inspect && phone.matches) ||
            event.clientX < box.left ||
            event.clientX > box.right ||
            event.clientY < box.top ||
            event.clientY > box.bottom
          ) {
            modal.close()
          }
        }
      })
    }
  }

  // Only a tap at priority pauses for inspection. A drag, a keyboard
  // activation or a tap answering a prompt already expresses intent.
  function inspectTap(card: Card, activate: (id: number) => void) {
    const scene = current()
    const id = card.id
    if (
      scene.phase !== 'priority' ||
      scene.targetPrompt ||
      scene.choice ||
      scene.targets.includes(id)
    ) {
      return false
    }
    showCard(card)
    if (
      scene.busy ||
      scene.readOnly ||
      card.phasedOut ||
      !scene.actions.some((a) => a.id === id) ||
      !(scene.playable.includes(id) || scene.manaSources?.includes(id))
    ) {
      return true
    }
    const action = document.createElement('button')
    action.id = 'use-card'
    const offers = scene.actions.filter((offer) => offer.id === id)
    if (offers.length === 1) {
      const offer = offers[0].action
      action.setAttribute('aria-label', offer.label)
      action.innerHTML = rulesMarkup(offer.abilityText ? actionTitle(offer) : offer.label)
    } else {
      action.textContent = 'Choose an action'
    }
    action.onclick = () => {
      inspect.close()
      const next = current()
      if (
        scene.decisionKey === next.decisionKey &&
        !next.busy &&
        !next.readOnly &&
        !byId('game').inert &&
        next.actions.some((a) => a.id === id)
      ) {
        activate(id)
      }
    }
    byId('detail').append(action)
    return true
  }

  function close() {
    inspect.close()
    byId('zones').close()
  }
  function transition(scene: Scene) {
    inspect.close()
    const zones = byId('zones')
    if (
      scene.spectator ||
      scene.promptKind ||
      scene.outcome ||
      (zones.hasAttribute('data-known') && !scene.knownHand.length)
    ) {
      zones.close()
    }
  }
  return { showCard, showZones, close, transition, bindDismiss, inspectTap }
}
