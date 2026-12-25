import type { Transfer } from './motion'
import type { Piece, Model } from './meshes'
import type { Motion } from './animation'

export type Arrival = Motion & {
  token: boolean
  /** Drawn width of the source piece, when the move starts from one. */
  width?: number
}

/**
 * The first pose of an arrival drawn at a piece `width` wide. A pose's `fit`
 * scales its own piece's size, so a card leaving a larger hand piece keeps
 * that size at the start instead of jumping to its lane size.
 */
export function arrivalStart(entry: Arrival, width: number) {
  return entry.width
    ? { ...entry.from, fit: ((entry.from.fit ?? 1) * entry.width) / width }
    : entry.from
}

export function zoneTransfers(
  game: HTMLElement,
  nodes: Map<string, Piece>,
  release: (node: Model) => void,
) {
  // Stage before the rows change. Reuse the outgoing mesh until it reaches
  // the zone, but remove it from picking along with its button.
  const zoneLabels: Partial<Record<Transfer['zone'], string>> = {
    hand: 'Hand',
    library: 'Draw',
    graveyard: 'Graveyard',
    command: 'Command zone',
    exile: 'Exile',
  }
  const exits = new Map<Piece, Motion>()
  const incoming = new Map<number, Arrival>()
  const outgoing = new Map<number, Motion>()
  function clearTransfers() {
    for (const n of exits.keys()) {
      release(n)
    }
    exits.clear()
    incoming.clear()
    outgoing.clear()
    game.querySelectorAll('.zone-event').forEach((el) => el.remove())
  }
  function transfer(routes: Transfer[]) {
    const now = performance.now()
    for (const [i, route] of routes.entries()) {
      const { from, to, own, zone, duration } = route
      const pieces = Array.from(nodes.values())
      const source =
        from == null
          ? undefined
          : (pieces.find((n) => n.card.id === from) ??
            pieces.find((n) => n.card.pileIds?.includes(from)))
      const start = now + Math.min(i, 4) * 38
      const selector = own
        ? '#own-zones'
        : route.seatId
          ? `[data-seat-id="${route.seatId}"] .zones`
          : '#enemy-zones'
      const seat = own
        ? game.querySelector('#near')?.getAttribute('data-seat-id')
        : (route.seatId ?? game.querySelector('#opponent')?.getAttribute('data-player-seat'))
      const pile = game.querySelector<HTMLElement>('[data-pile="' + seat + '-' + zone + '"]')
      const anchor = pile?.offsetWidth ? pile : game.querySelector<HTMLElement>(selector)
      if (!anchor) {
        continue
      }
      const box = anchor.getBoundingClientRect()
      const edge = {
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
        z: 24,
        yaw: -0.22,
        fit: 0.16,
        roll: 0.5,
      }
      const origin = source?.current ?? source?.base ?? edge
      if (to != null) {
        incoming.set(to, {
          start,
          duration,
          from: origin,
          to: edge,
          dealing: true,
          token: zone === 'token',
          destination: zone === 'hand' ? 'hand' : undefined,
          width: source && source.base.w * source.unit,
        })
      } else if (source && from != null) {
        const destination =
          zone === 'exile' || zone === 'graveyard' || zone === 'hand' ? zone : undefined
        outgoing.set(from, { start, duration, from: origin, to: edge, dealing: true, destination })
      }
      // An exiled card with a destination goes under the permanent that holds it.
      if (zone === 'exile' && to != null) {
        continue
      }
      const label = zoneLabels[zone]
      if (anchor === pile) {
        anchor.animate([{ filter: 'brightness(1.6)' }, { filter: 'none' }], {
          duration: duration + 160,
        })
        continue
      }
      if (!label) {
        continue
      }
      const mark = document.createElement('span')
      mark.className = 'zone-event'
      mark.textContent = label
      anchor.querySelector('.zone-event')?.remove()
      anchor.append(mark)
      mark.animate(
        [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }],
        { duration: duration + 550 },
      ).onfinish = () => mark.remove()
    }
  }
  return { exits, incoming, outgoing, clearTransfers, transfer }
}
