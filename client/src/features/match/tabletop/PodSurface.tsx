import { useEffect, useRef, useState } from 'react'
import type { SeatBoard } from '@engine/state/gre-projection'
import { playerLabel } from '@engine/state/gre-constants'
import { actionTuples } from '@shared/cards/action-tuples'
import { ComposedCardBody, cardBodyFromView } from '@shared/cards/ComposedCardBody'
import { plays } from './projection'
import { legalActionKey, type CardView } from '@engine/state/gre-view-types'
import { ManaPool } from '@features/match/board/ManaPool'
import { isLand, isCreature } from '@features/match/board/board-derive'
import { CardPreview } from '@features/match/board/CardPreview'
import { SeatMarkers } from '@features/match/board/SeatMarkers'
import { PromptDock } from '@features/match/prompts/PromptDock'
import { artCropUrl } from '@shared/cards/scryfall'
import type { TableFrame } from './session'
import './pod.css'

type SeatZone = 'graveyard' | 'exile' | 'hand'

export function PodSurface({ frame, seats }: { frame: TableFrame; seats: SeatBoard[] }) {
  const { board, commands, view } = frame
  const [inspectId, inspect] = useState<number | null>(null)
  const [menuId, setMenuId] = useState<number | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [zone, browse] = useState<{ seat: number; key: SeatZone } | null>(null)
  const allCards = [
    ...board.stack,
    ...seats.flatMap((s) => [
      ...s.battlefield,
      ...s.commanders,
      ...s.hand,
      ...s.graveyard,
      ...s.exile,
    ]),
    ...(board.inspectableCards ?? []),
  ]
  const inspected = allCards.find((c) => c.instanceId === inspectId)
  const shownZone = zone && seats.find((s) => s.player.seatId === zone.seat)
  const label = (seat: number) => playerLabel(seat, board.viewerSeatId, seats.length)
  const binding = commands?.binding?.view === board.prompt ? commands?.binding : null
  const offers = commands && !board.prompt ? plays(board) : []
  const clickableIds = new Set(
    [
      ...board.hand,
      ...board.stack,
      ...seats.flatMap((s) => [...s.battlefield, ...s.commanders]),
    ].map((c) => c.instanceId),
  )
  const extraCards = board.nonHandActionCards.filter((n) => !clickableIds.has(n.card.instanceId))
  const otherCards = [...new Map(extraCards.map((n) => [n.card.instanceId, n.card])).values()]
  const menu = menuId == null ? [] : offers.filter((a) => a.instanceId === menuId)
  const showMenu = menu.length > 0
  useEffect(() => {
    const node = dialog.current
    if (showMenu && node && !node.open) {
      node.showModal()
    }
    return () => node?.close()
  }, [showMenu])
  function target(id: number) {
    if (binding?.kind !== 'targets' || !binding.controls || binding.view.waiting) {
      return
    }
    const candidates = binding.view.candidates.filter((c) => c.targetInstanceId === id)
    return candidates.length === 1 ? () => void binding.controls?.choose(candidates[0]!) : undefined
  }
  function cardTile(c: CardView, area: 'field' | 'hand' | 'command' | 'browse' = 'field') {
    const choose = target(c.instanceId)
    const offered = area === 'browse' ? [] : offers.filter((a) => a.instanceId === c.instanceId)
    const action = offered.length === 1 ? offered[0] : undefined
    const open = () => {
      if (action) {
        commands?.play(action)
      } else if (offered.length > 1) {
        setMenuId(c.instanceId)
      } else {
        inspect(c.instanceId)
      }
    }
    const attack =
      board.prompt?.kind === 'attackers'
        ? board.prompt.attackers.find(
            (row) => row.attackerInstanceId === c.instanceId && row.selected,
          )
        : undefined
    const name = c.faceDown ? 'Face-down card' : c.name
    const recipient =
      c.attacking && c.attackTargetId
        ? seats.find((s) => s.player.seatId === c.attackTargetId)
        : null
    return (
      <button
        type="button"
        key={c.instanceId}
        className="pod-card"
        data-card={name}
        data-area={area}
        data-action-tuples={actionTuples(offered)}
        aria-haspopup={offered.length > 1 ? 'dialog' : undefined}
        onFocus={() => inspect(c.instanceId)}
        onMouseEnter={() => inspect(c.instanceId)}
        data-instance-id={c.instanceId}
        data-playable={offered.length > 0 || undefined}
        data-targetable={!!choose || undefined}
        data-tapped={c.tapped || undefined}
        data-attacking={!!(c.attacking || attack) || undefined}
        aria-label={
          choose
            ? 'Target ' + name
            : attack
              ? name + ' attacks ' + attack.damageRecipientName
              : (action?.label ?? name)
        }
        onClick={choose ?? open}
      >
        {area === 'hand' ? (
          <ComposedCardBody card={cardBodyFromView(c)} decorativeArt />
        ) : (
          <>
            {c.imageUrl && !view.hideCardArt && !c.faceDown && (
              <img src={artCropUrl(c.imageUrl)} alt="" loading="lazy" />
            )}
            <span>{name}</span>
            {(c.powerToughness || c.tapped || c.attacking || attack || c.commanderTax) && (
              <small>
                {[
                  c.powerToughness,
                  c.tapped && 'Tapped',
                  c.commanderTax ? '+' + c.commanderTax + ' tax' : undefined,
                  attack
                    ? '→ ' + attack.damageRecipientName
                    : c.attacking &&
                      '→ ' +
                        (recipient
                          ? label(recipient.player.seatId)
                          : c.attackTargetName || 'Attacking'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            )}
          </>
        )}
      </button>
    )
  }
  function field(s: SeatBoard) {
    const p = s.player
    const choose = target(p.seatId)
    const names = s.commanderNames?.length ? s.commanderNames : s.commanders.map((c) => c.name)
    const name = !p.isViewer && names.length ? names.join(' & ') : label(p.seatId)
    const lands = s.battlefield.filter((c) => isLand(c) && !isCreature(c))
    const landIds = new Set(lands.map((c) => c.instanceId))
    const nonlands = s.battlefield.filter((c) => !landIds.has(c.instanceId))
    return (
      <section
        className="pod-field"
        data-seat-id={p.seatId}
        data-active={p.isActive || undefined}
        data-eliminated={p.eliminated || undefined}
        key={p.seatId}
        aria-label={label(p.seatId) + ' battlefield'}
      >
        <header>
          <div>
            <strong>{name}</strong>
            <small>
              {[
                name !== label(p.seatId) && label(p.seatId),
                p.eliminated ? 'Eliminated' : p.isActive && 'Active turn',
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
          <button
            className="pod-life"
            disabled={!choose}
            onClick={choose}
            aria-label={label(p.seatId) + ', ' + p.lifeTotal + ' life'}
          >
            {p.lifeTotal}
            <small>life</small>
          </button>
        </header>
        {s.commanders.length > 0 && (
          <div className="pod-command" aria-label="Command zone">
            {s.commanders.map((c) => cardTile(c, 'command'))}
          </div>
        )}
        <div className="pod-zones">
          <button onClick={() => browse({ seat: p.seatId, key: 'hand' })}>
            Hand {p.handCount}
          </button>
          <span>Library {p.libraryCount}</span>
          <button onClick={() => browse({ seat: p.seatId, key: 'graveyard' })}>
            Grave {p.graveyardCount}
          </button>
          {p.exileCount > 0 && (
            <button onClick={() => browse({ seat: p.seatId, key: 'exile' })}>
              Exile {p.exileCount}
            </button>
          )}
        </div>
        <ManaPool owner={label(p.seatId)} pool={p.manaPool} />
        <SeatMarkers
          owner={label(p.seatId)}
          markers={p.markers ?? []}
          hideCardArt={view.hideCardArt}
        />
        {nonlands.length > 0 && (
          <div className="pod-permanents" aria-label="Permanents">
            {nonlands.map((c) => cardTile(c))}
          </div>
        )}
        {lands.length > 0 && (
          <div className="pod-lands" aria-label="Lands">
            {lands.map((c) => cardTile(c))}
          </div>
        )}
      </section>
    )
  }
  const mySeat = seats.find((s) => s.player.isViewer)
  return (
    <div className="pod-table" data-tabletop="pod">
      <div className="pod-playmat">
        <section className="pod-opponents" aria-label="Opponents">
          {seats.filter((s) => !s.player.isViewer).map(field)}
        </section>
        {mySeat && field(mySeat)}
        <section className="pod-hand" aria-label="Your hand">
          {board.hand.map((c) => cardTile(c, 'hand'))}
        </section>
      </div>
      <aside className="pod-rail" aria-label="Decisions and stack">
        {board.stack.length > 0 && !view.hideStack && (
          <section className="pod-stack">
            <h3>Stack · {board.stackCount}</h3>
            {board.stack.map((c) => {
              const targets = board.targetArrows
                .filter((edge) => edge.from === String(c.instanceId))
                .map((edge) => {
                  const id = Number(edge.to)
                  return seats.some((s) => s.player.seatId === id)
                    ? label(id)
                    : allCards.find((card) => card.instanceId === id)?.name
                })
                .filter(Boolean)
              return (
                <div className="pod-stack-item" key={c.instanceId}>
                  {cardTile(c)}
                  <div>
                    <strong>{label(c.controllerSeatId)}</strong>
                    {targets.length > 0 && <small>Target · {targets.join(', ')}</small>}
                  </div>
                </div>
              )
            })}
          </section>
        )}
        {board.prompt && (
          <PromptDock
            prompt={board.prompt}
            binding={binding}
            cards={allCards}
            notice={board.actionNotice}
          />
        )}
        {!board.prompt && !board.gameOver && (
          <section className="pod-priority">
            <h3>
              {board.canPass
                ? 'Your priority'
                : board.activeSeatId
                  ? label(board.activeSeatId) + ' · ' + board.phaseName
                  : 'Opening hand'}
            </h3>
            {board.actionNotice && <p role="status">{board.actionNotice}</p>}
            {commands && board.canPass && (
              <div>
                <button className="pod-primary" onClick={commands.pass}>
                  {board.stack.length ? 'Resolve' : 'Pass'}
                </button>
                <button onClick={commands.endTurn}>End turn</button>
              </div>
            )}
            {frame.onStopPassing && <button onClick={frame.onStopPassing}>Stop passing</button>}
            {otherCards.map((c) => cardTile(c))}
            {offers
              .filter((a) => !a.instanceId)
              .map((a) => (
                <button key={legalActionKey(a)} onClick={() => commands?.play(a)}>
                  {a.label}
                </button>
              ))}
          </section>
        )}
        {shownZone && zone && (
          <section className="pod-zone-browser">
            <header>
              <h3>
                {label(zone.seat)} · {zone.key}
              </h3>
              <button onClick={() => browse(null)}>Close</button>
            </header>
            {shownZone[zone.key].length ? (
              shownZone[zone.key].map((c) => cardTile(c, 'browse'))
            ) : (
              <p>No visible cards</p>
            )}
          </section>
        )}
        {inspected && (
          <section className="pod-inspection">
            <header>
              <h3>{inspected.name}</h3>
              <button onClick={() => inspect(null)}>Close</button>
            </header>
            {offers
              .filter((a) => a.instanceId === inspected.instanceId)
              .map((a) => (
                <button
                  className="pod-primary"
                  key={legalActionKey(a)}
                  onClick={() => {
                    inspect(null)
                    commands?.play(a)
                  }}
                >
                  {a.label}
                </button>
              ))}
            <CardPreview card={inspected} hideCardArt={view.hideCardArt} replay={frame.replay} />
          </section>
        )}
      </aside>
      {showMenu && (
        <dialog className="pod-offers" ref={dialog} onCancel={() => setMenuId(null)}>
          <h3>{menu[0]?.cardName}</h3>
          {menu.map((a) => (
            <button
              key={legalActionKey(a)}
              data-action-key={legalActionKey(a)}
              onClick={() => {
                setMenuId(null)
                commands?.play(a)
              }}
            >
              {a.label}
            </button>
          ))}
          <button onClick={() => setMenuId(null)}>Cancel</button>
        </dialog>
      )}
    </div>
  )
}
