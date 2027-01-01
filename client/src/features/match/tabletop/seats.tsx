import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { ManaPool } from '@features/match/board/ManaPool'
import { SeatMarkers } from '@features/match/board/SeatMarkers'
import { Cost, offerAttributes } from './mana'
import { type ById } from './dom'
import { PileButton, PileView } from './zone-piles'
import { opponentName, seatName, type Scene, type ZonePile } from './projection'
import type { SeatBoard } from '@engine/state/gre-projection'
import { card, type Card, exileLabel } from './cards'

type Seat = 'own' | 'enemy'
type Inspect = (c: Card, context?: string) => void
type Zones = (seat: Seat, known?: boolean, pile?: ZonePile) => void
type SeatProps = {
  scene: Scene
  seat: Seat
  inspect: Inspect
  hideArt: boolean
  open: Zones
  play: (scene: Scene, id: number, key: string) => void
}
function Icon({ card, hideArt }: { card: Card; hideArt: boolean }) {
  return card.art && !hideArt ? (
    <img alt={card.name} loading="lazy" draggable={false} src={card.art} />
  ) : null
}
function EffectPins({
  scene,
  inspect,
  hideArt,
  id,
}: Pick<SeatProps, 'scene' | 'inspect' | 'hideArt'> & { id: number }) {
  const effects = scene.effects.filter((e) => e.card.controller === id)
  if (!effects.length) {
    return null
  }
  return (
    <aside className="effect-pins" aria-label="Emblems and pending effects">
      {effects.map(({ card: c, owner, label, count }) => {
        const you = c.controller === scene.viewerSeatId && !scene.spectator
        const prefix = you ? 'Your' : owner + "'s"
        const title =
          c.name + (c.view.ringAbilities == null ? '' : ' ' + c.view.ringAbilities + '/4')
        const name =
          (label === 'Emblem' ? prefix + ' emblem: ' : owner + ' · ' + label + ' · ') +
          title +
          (count > 1 ? ' × ' + count : '')
        return (
          <button
            key={c.id}
            data-card-id={c.id}
            data-pending={label !== 'Emblem' || undefined}
            data-owner={you ? 'self' : 'enemy'}
            aria-label={name}
            onClick={() => inspect(c, name)}
          >
            <span aria-hidden="true">
              {c.art && !hideArt ? (
                <img alt="" src={c.art} draggable={false} />
              ) : (
                c.name.replace(/^The /, '').slice(0, 2)
              )}
            </span>
            {count > 1 ? (
              <b>×{count}</b>
            ) : (
              c.view.ringAbilities != null && <b>{c.view.ringAbilities}/4</b>
            )}
          </button>
        )
      })}
    </aside>
  )
}

export function SeatInfo({ scene, seat, inspect, hideArt, open, play }: SeatProps) {
  const mine = seat === 'own'
  const owner = mine ? 'Your' : opponentName(scene) + "'s"
  const info = scene[`${seat}Details`]
  function tile(card: Card, label: string, value: string) {
    return (
      <button
        key={card.id}
        aria-label={label}
        data-card={card.name}
        data-emblem={info.emblems.includes(card) || undefined}
        data-library-top={info.top.includes(card) || undefined}
        data-instance-id={card.id}
        onClick={() => inspect(card, value)}
      >
        <Icon card={card} hideArt={hideArt} />
        {value}
      </button>
    )
  }
  const known = scene.knownHand.slice(0, scene.enemyHandCount)
  return (
    <>
      {mine &&
        !scene.readOnly &&
        scene.otherActions.map((offer) => (
          <button
            key={offer.key}
            {...offerAttributes(offer)}
            disabled={scene.busy}
            onClick={() => play(scene, offer.id, offer.key)}
          >
            {offer.action.label}
            {offer.cost && <Cost text={' · ' + offer.cost} />}
          </button>
        ))}
      <ManaPool owner={owner} pool={info.pool} />
      <SeatMarkers owner={owner} markers={info.markers} hideCardArt={hideArt} />
      {!mine &&
        scene.enemyCommand.map((c) =>
          tile(
            c,
            owner +
              ' commander: ' +
              c.name +
              ', ' +
              (c.tax ? 'commander tax {' + c.tax + '}' : 'no commander tax'),
            c.name + (c.tax ? ' +' + c.tax : ''),
          ),
        )}
      {info.dungeon.map((c) =>
        tile(
          c,
          owner + ' dungeon: ' + c.name + ', ' + (info.progress?.room ?? 'entering'),
          info.progress?.room ?? c.name,
        ),
      )}
      {info.progress?.completed.length ? (
        <span>Completed: {info.progress.completed.join(', ')}</span>
      ) : null}
      {info.emblems.map((c) =>
        tile(
          c,
          owner + ' emblem: ' + c.name,
          c.view.ringAbilities == null ? c.name : c.name + ' ' + c.view.ringAbilities + '/4',
        ),
      )}
      {info.top.map((c) =>
        tile(
          c,
          owner + ' library, ' + scene[`${seat}LibraryCount`] + ': inspect the top card',
          'Top · ' + c.name,
        ),
      )}
      {!mine && known.length > 0 && (
        <section
          role="region"
          aria-label={opponentName(scene) + ' hand: ' + scene.enemyHandCount + ' cards'}
          data-zone="hand"
          data-owner="opponent"
          data-zone-count={scene.enemyHandCount}
        >
          <span>
            {known.length} known · {scene.enemyHandCount - known.length} concealed
          </span>
          {known.map((c) => (
            <button
              key={c.id}
              aria-label={
                'Inspect ' + c.name + ' in ' + opponentName(scene, 'opponent') + "'s hand"
              }
              data-card={c.name}
              data-instance-id={c.id}
              onClick={() => open(seat, true)}
            >
              <Icon card={c} hideArt={hideArt} />
              {c.name}
            </button>
          ))}
        </section>
      )}
    </>
  )
}

export function ZoneList({ scene, seat, inspect, hideArt }: SeatProps) {
  const mine = seat === 'own'
  const info = scene[`${seat}Details`]
  const progress = info.progress
  const hand = mine ? scene.hand : scene.knownHand
  const zones = [
    ['Hand', mine ? hand.length : scene.enemyHandCount, hand],
    ...scene.piles
      .filter((p) => p.id === (mine ? scene.viewerSeatId : scene.opponentSeatId))
      .map((p) => [p.name, p.count, p.cards] as const),
    ['Command zone', scene[`${seat}Command`].length, scene[`${seat}Command`]],
    ['Sideboard', info.sideboard.length, info.sideboard],
    ['Dungeon', info.dungeon.length, info.dungeon],
    ['Emblems', info.emblems.length, info.emblems],
  ] as const
  const [selected, select] = useState('Hand')
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const dialog = list.current?.closest('dialog')
    function reset() {
      select('Hand')
    }
    dialog?.addEventListener('close', reset)
    return () => dialog?.removeEventListener('close', reset)
  }, [])
  const visible = zones.filter(
    ([name, count]) => count || ['Hand', 'Library', 'Graveyard', 'Exile'].includes(name),
  )
  const tabs = visible.map(([name, count]) => ({ name: String(name), count }))
  if (scene.history?.length) {
    tabs.push({ name: 'Recent', count: scene.history.length })
  }
  const active = tabs.some((t) => t.name === selected) ? selected : 'Hand'
  return (
    <div data-list={seat} ref={list}>
      <nav aria-label="Zones">
        {tabs.map(({ name, count }) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === active}
            onClick={() => select(name)}
          >
            {name === 'Library' ? 'Deck' : name === 'Command zone' ? 'Command' : name}{' '}
            <b>{count}</b>
          </button>
        ))}
      </nav>
      {visible.map(([name, count, cards]) => {
        const zone = name === 'Command zone' ? 'command' : name.toLowerCase()
        return (
          <section
            key={zone}
            data-current={active === name || undefined}
            data-hand={name === 'Hand' || undefined}
            data-zone={name === 'Hand' || name === 'Library' ? undefined : zone}
            data-owner={mine ? 'self' : 'opponent'}
            data-count={count}
          >
            <h3>
              <span>{name}</span>
              <b>{count}</b>
            </h3>
            {(!count || !cards.length || (name === 'Hand' && cards.length < count)) && (
              <p className="zone-note">
                {!count
                  ? 'Empty'
                  : name === 'Library'
                    ? 'The top card is hidden.'
                    : name === 'Hand'
                      ? cards.length
                        ? 'Only revealed cards are shown.'
                        : 'No cards revealed.'
                      : 'No visible cards.'}
              </p>
            )}
            {cards.map((c) => (
              <button
                key={c.id}
                onClick={() =>
                  inspect(c, name === 'Dungeon' ? (progress?.room ?? undefined) : undefined)
                }
                data-card={c.name}
              >
                <Icon card={c} hideArt={hideArt} />
                {name === 'Library' ? 'Top · ' : ''}
                {c.name}
                {c.links.map((link, i) => (
                  <small key={i}>{exileLabel(link)}</small>
                ))}
                {name === 'Dungeon' && progress?.room ? ' · ' + progress.room : ''}
              </button>
            ))}
          </section>
        )
      })}
      {progress?.completed.length ? <p>Completed · {progress.completed.join(', ')}</p> : null}
      {scene.history?.length ? (
        <section className="recent" data-current={active === 'Recent' || undefined}>
          <h2>Recent plays</h2>
          {[...scene.history].reverse().map((entry) => (
            <p key={entry.id}>
              <small>T{entry.turn}</small>
              {entry.text}
            </p>
          ))}
        </section>
      ) : null}
    </div>
  )
}

const ENEMY_LANES = [
  ['far', 'lands'],
  ['enemy-supports', 'other permanents'],
  ['attackers', 'creatures'],
] as const

export function createSeats(
  byId: ById,
  body: HTMLElement,
  inspect: Inspect,
  open: Zones,
  play: SeatProps['play'],
) {
  const root = createRoot(byId('zone-list'))
  const seats = ['own', 'enemy'] as const
  let browsing: number | undefined
  function enemyView(scene: Scene, seat: SeatBoard): Scene {
    const { player } = seat
    return {
      ...scene,
      enemyHandCount: player.handCount,
      enemyLibraryCount: player.libraryCount,
      opponentSeatId: player.seatId,
      knownHand: seat.hand.map(card),
      enemyCommand: seat.commanders.map(card),
      enemyDetails: {
        pool: player.manaPool,
        markers: player.markers ?? [],
        progress: seat.dungeon,
        dungeon: seat.dungeonCard ? [card(seat.dungeonCard)] : [],
        top: seat.libraryTop ? [card(seat.libraryTop)] : [],
        emblems: seat.emblems.map(card),
        sideboard: [],
      },
    }
  }
  function render(scene: Scene) {
    const human = byId('human-life')
    const other = byId('enemy-life')
    byId('player').setAttribute('aria-description', scene.human + ' life')
    byId('opponent').setAttribute('aria-description', scene.enemy + ' life')
    human.dataset['life'] = human.textContent = String(scene.human)
    other.dataset['life'] = other.textContent = String(scene.enemy)
    const {
      step,
      turn,
      mulligans,
      ownHandCount,
      enemyHandCount,
      enemyLibraryCount,
      ownLibraryCount,
    } = scene
    Object.assign(body.dataset, { step, mulligans, phaseName: scene.phaseName })
    const game = byId('game')
    if (scene.promptKind && !scene.choice && !scene.readOnly) {
      game.dataset['prompt'] = scene.promptKind
    } else {
      delete game.dataset['prompt']
    }
    byId('rival').textContent = scene.rival
    byId('player').toggleAttribute('data-out', scene.out)
    byId('player').querySelector('small')!.textContent = scene.out
      ? 'You’re out'
      : (scene.viewerName ?? (scene.teammateSeatId ? 'Our team' : 'You'))
    for (const [id, lane] of ENEMY_LANES) {
      byId(id).setAttribute('aria-label', opponentName(scene) + ' ' + lane)
    }
    byId('timing').textContent = turn ? 'Turn ' + turn : 'Opening hand'
    body.dataset['active'] = scene.myTurn ? 'self' : 'opponent'

    for (const seat of seats) {
      const own = seat === 'own'
      const zone = byId(seat + '-zones')
      const count = own ? ownHandCount : enemyHandCount
      const deck = own ? ownLibraryCount : enemyLibraryCount
      const concealed = !own && !scene.knownHand.length && !!count
      const label = zone.querySelector('.zone-counts') ?? document.createElement('span')
      label.className = 'zone-counts'
      if (!label.isConnected) {
        zone.prepend(label)
      }
      label.innerHTML =
        '<span' +
        (concealed
          ? ' data-zone="hand" data-owner="opponent" data-zone-count="' + count + '"'
          : '') +
        '>Hand ' +
        count +
        '</span><span class="separator"> · </span><span data-zone="library" data-owner="' +
        (own ? 'self' : 'opponent') +
        '" data-count="' +
        deck +
        '">Deck ' +
        deck +
        '</span>'
      zone.setAttribute(
        'aria-label',
        (own ? 'Your' : opponentName(scene)) + ' zones, ' + label.textContent,
      )
    }
    // The field's ResizeObserver measures the committed rows.
    const hideArt = body.dataset['cardArt'] === 'off'
    const dialog = byId('zones')
    const activePile = dialog.open && scene.piles.find((p) => p.key === dialog.dataset['pile'])
    function openPile(pile: ZonePile) {
      open(pile.own ? 'own' : 'enemy', false, pile)
      render(scene)
    }
    root.render(
      <>
        {Array.from(new Set(scene.piles.map((p) => p.id)), (id) => {
          const host =
            id === scene.viewerSeatId
              ? 'own-piles'
              : scene.seats.length
                ? 'opponent-' + id + '-piles'
                : 'enemy-piles'
          return createPortal(
            <>
              <EffectPins scene={scene} id={id} inspect={inspect} hideArt={hideArt} />
              {scene.piles
                .filter((p) => p.id === id)
                .map((pile) => (
                  <PileButton key={pile.key} pile={pile} hideArt={hideArt} open={openPile} />
                ))}
            </>,
            byId(host),
            host,
          )
        })}
        {activePile &&
          createPortal(
            <PileView
              pile={activePile}
              piles={scene.piles}
              open={openPile}
              hideArt={hideArt}
              inspect={inspect}
            />,
            byId('pile-view'),
          )}
        {seats.map((seat) => {
          const opponent = seat === 'enemy' && scene.seats.find((s) => s.player.seatId === browsing)
          const props = {
            scene: opponent ? enemyView(scene, opponent) : scene,
            seat,
            inspect,
            hideArt,
            open,
            play,
          }
          return (
            <div key={seat}>
              <ZoneList {...props} />
              {(seat === 'own' || !scene.seats.length) &&
                createPortal(<SeatInfo {...props} />, byId(seat + '-info'))}
              {seat === 'enemy' &&
                scene.seats
                  .filter((s) => !s.player.isViewer)
                  .map((s) =>
                    createPortal(
                      <>
                        <ManaPool owner={seatName(s)} pool={s.player.manaPool} />
                        <SeatMarkers
                          owner={seatName(s)}
                          markers={s.player.markers ?? []}
                          hideCardArt={hideArt}
                        />
                      </>,
                      byId('opponent-' + s.player.seatId + '-markers'),
                      String(s.player.seatId),
                    ),
                  )}
            </div>
          )
        })}
      </>,
    )
  }
  return {
    render,
    browse: (id: number, scene: Scene) => {
      browsing = id
      render(scene)
    },
    dispose: () => queueMicrotask(() => root.unmount()),
  }
}
