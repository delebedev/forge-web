import { artCropUrl } from '@shared/cards/scryfall'
import type { ById } from './dom'
import { shortName } from './player-names'
import { seatName, type Scene } from './projection'

// The DOM lanes are both the semantic battlefield and the geometry measured
// by the card renderer. Keep them mounted when a seat leaves the game.
export function createOpponentFields(byId: ById, open: (seat: Scene['seats'][number]) => void) {
  const host = byId('opponent-fields')
  const eliminated = byId('eliminated')
  const panels = new Map<number, ReturnType<typeof column>>()
  function column(id: number) {
    const prefix = 'opponent-' + id + '-'
    const el = document.createElement('section')
    el.className = 'opponent-field'
    el.dataset['seatId'] = String(id)
    el.innerHTML = `
      <div class="opponent-heading">
        <button id="${prefix}plate" class="seat enemy" data-player-seat="${id}" disabled>
          <b id="${prefix}life" data-life></b>
          <span class="seat-identity"><strong data-seat-name></strong><strong class="phone-name"></strong><small></small></span>
        </button>
        <button class="zones" type="button">
          <span class="zone-counts"><span class="hand-count"></span><span class="library-count"></span></span>
        </button>
        <div class="zone-piles" id="${prefix}piles"></div>
        <div class="opponent-markers seat-info" id="${prefix}markers"></div>
      </div>
      <div class="score">
        <div class="land-row">
          <button class="pile-toggle" id="${prefix}lands-toggle" aria-controls="${prefix}lands" hidden>
            <svg viewBox="0 0 24 24"><path d="M8 6 2 12l6 6m8-12 6 6-6 6"/></svg>
          </button>
          <div class="lands" id="${prefix}lands" role="region" data-zone="battlefield" data-owner="opponent"></div>
        </div>
        <div class="lands supports" id="${prefix}supports" role="region" data-zone="battlefield" data-owner="opponent"></div>
      </div>
      <div class="creature-lane">
        <div class="row" id="${prefix}creatures" role="region" data-zone="battlefield" data-owner="opponent"></div>
        <button class="token-toggle" id="${prefix}creatures-tokens" aria-controls="${prefix}creatures" hidden></button>
      </div>`
    host.append(el)
    return {
      el,
      out: document.createElement('span'),
      plate: el.querySelector<HTMLButtonElement>('.seat')!,
      life: el.querySelector<HTMLElement>('[data-life]')!,
      phoneName: el.querySelector<HTMLElement>('.phone-name')!,
      name: el.querySelector<HTMLElement>('[data-seat-name]')!,
      status: el.querySelector<HTMLElement>('small')!,
      zones: el.querySelector<HTMLButtonElement>('.zones')!,
      handCount: el.querySelector<HTMLElement>('.hand-count')!,
      libraryCount: el.querySelector<HTMLElement>('.library-count')!,
    }
  }
  return (scene: Scene) => {
    const opponents = scene.seats.filter((s) => !s.player.isViewer)
    const pod = opponents.length > 1
    for (const [id, panel] of panels) {
      if (!opponents.some((s) => s.player.seatId === id)) {
        panel.el.remove()
        panel.out.remove()
        panels.delete(id)
      }
    }
    const teams = scene.allies.length > 0
    const archenemy = scene.allies.length === 2
    byId('game').toggleAttribute('data-teams', teams)
    byId('game').toggleAttribute('data-archenemy', archenemy)
    const firstRival = opponents.find((s) => !scene.allies.includes(s.player.seatId))
    host.hidden = !pod
    byId('game').dataset['tabletop'] = pod ? 'pod' : 'duel'
    byId('player').dataset['playerSeat'] = String(scene.viewerSeatId)
    byId('near').dataset['seatId'] = String(scene.viewerSeatId)
    const duelSeat = byId('opponent')
    if (pod) {
      delete duelSeat.dataset['playerSeat']
      duelSeat.disabled = true
      duelSeat.classList.remove('possible', 'chosen')
    } else {
      duelSeat.dataset['playerSeat'] = String(scene.opponentSeatId)
    }
    const crowded = opponents.filter((s) => !s.player.eliminated).length > 2
    for (const seat of opponents) {
      const p = seat.player
      const entry = panels.get(p.seatId) ?? column(p.seatId)
      panels.set(p.seatId, entry)
      const name = seatName(seat)
      const label = 'Seat ' + p.seatId
      // Keep the last public label even when the commander leaves with its owner.
      if (!p.eliminated || !entry.out.textContent) {
        entry.out.textContent = seat.compactName ?? label
        entry.out.title = name + ' · ' + label
      }
      if (!p.eliminated || !pod) {
        entry.out.remove()
      } else if (!entry.out.parentNode) {
        eliminated.append(entry.out)
      }
      entry.name.textContent = crowded && !seat.person ? shortName(name) : name
      entry.phoneName.textContent = seat.person || shortName(name)
      entry.phoneName.title = name
      entry.name.title = name
      entry.el.setAttribute('aria-label', label + ', ' + name)
      entry.plate.dataset['seatName'] = name
      entry.life.dataset['life'] = entry.life.textContent = String(p.lifeTotal)
      const portrait =
        seat.commanderPortrait || seat.commanders.find((c) => c.artwork)?.artwork?.imageUrl
      if (portrait) {
        entry.life.style.setProperty(
          '--leader-art',
          'url("' + artCropUrl(portrait).replace(/["\\]/g, '\\$&') + '")',
        )
      } else {
        entry.life.style.removeProperty('--leader-art')
      }
      const ally = scene.allies.includes(p.seatId)
      entry.el.toggleAttribute('data-second-ally', scene.allies[1] === p.seatId)
      entry.el.toggleAttribute('data-teammate', ally)
      entry.el.toggleAttribute('data-second-rival', teams && !ally && seat !== firstRival)
      const role = ally ? 'Teammate' : archenemy ? 'Archenemy' : 'Opposing team'
      const scheme =
        archenemy && !ally
          ? scene.history
              ?.slice()
              .reverse()
              .find((row) => row.scheme)?.scheme
          : undefined
      entry.status.title = scheme?.rules ?? ''
      entry.status.textContent = [
        teams ? role : name !== label && label,
        scheme && 'Last scheme: ' + scheme.name,
        p.eliminated && 'Eliminated',
      ]
        .filter(Boolean)
        .join(' · ')
      if (!teams && p.isActive && !p.eliminated) {
        const turn = document.createElement('span')
        turn.className = 'seat-turn'
        turn.textContent = name === label ? 'Active turn' : ' · Active turn'
        entry.status.append(turn)
      }
      entry.el.toggleAttribute('data-eliminated', !!p.eliminated)
      entry.el.toggleAttribute('data-active', teams ? ally === scene.myTurn : p.isActive)
      entry.handCount.textContent = 'Hand ' + p.handCount
      entry.libraryCount.textContent = 'Deck ' + p.libraryCount
      entry.zones.setAttribute(
        'aria-label',
        name + ' zones, hand ' + p.handCount + ', library ' + p.libraryCount,
      )
      entry.zones.onclick = () => open(seat)
      for (const lane of ['lands', 'supports', 'creatures']) {
        byId('opponent-' + p.seatId + '-' + lane).setAttribute('aria-label', name + ' ' + lane)
      }
    }
  }
}
