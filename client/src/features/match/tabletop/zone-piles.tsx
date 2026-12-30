import { currentFace } from '@shared/cards/card-faces'
import { CardPreviewFace } from '../board/CardPreview'
import type { Card } from './cards'
import type { ZonePile } from './projection'

type PileProps = { pile: ZonePile; hideArt: boolean }

export function PileButton({
  pile,
  hideArt,
  open,
}: PileProps & { open: (pile: ZonePile) => void }) {
  const { name, count, top, owner } = pile
  const visible = top
  const label =
    owner +
    ' ' +
    name.toLowerCase() +
    ', ' +
    count +
    (visible ? ', top card: ' + visible.name : count ? ', top card hidden' : ', empty')
  return (
    <button
      data-pile={pile.key}
      data-zone-pile={name.toLowerCase()}
      data-empty={!count || undefined}
      aria-label={label}
      onClick={() => open(pile)}
    >
      <span className="pile-stock" data-deep={count > 1 || undefined}>
        {visible ? (
          visible.art && !hideArt ? (
            <img src={visible.art} alt="" draggable={false} />
          ) : (
            <span className="pile-name">{visible.name}</span>
          )
        ) : count ? (
          <span className="sleeve" />
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {name === 'Graveyard' ? (
              <path d="M4 20h16M6 20V10a6 6 0 0 1 12 0v10M9 10h6m-5 4h4" />
            ) : name === 'Exile' ? (
              <path d="M19 12a7 7 0 1 1-7-7m1 6 7-7m-5 0h5v5" />
            ) : (
              <path d="M6 4h12v16H6z" />
            )}
          </svg>
        )}
        <b>{count}</b>
      </span>
      <span className="pile-label">{name}</span>
    </button>
  )
}

export function PileView({
  pile,
  hideArt,
  inspect,
  piles,
  open,
}: PileProps & {
  inspect: (c: Card) => void
  piles: ZonePile[]
  open: (pile: ZonePile) => void
}) {
  const { name, count, cards } = pile
  return (
    <>
      <div className="pile-switch" role="group" aria-label="Other zones">
        {piles
          .filter((p) => p.id === pile.id)
          .map((p) => (
            <button key={p.key} aria-pressed={p.key === pile.key} onClick={() => open(p)}>
              {p.name} <b>{p.count}</b>
            </button>
          ))}
      </div>
      <p>
        {!count
          ? 'Empty'
          : name === 'Library'
            ? cards.length
              ? 'Visible top card'
              : 'Top card hidden'
            : cards.length > 1
              ? 'Newest first'
              : '1 card'}
      </p>
      <div className="pile-cards">
        {cards.map((c) => (
          <button key={c.id} aria-label={c.name} onClick={() => inspect(c)}>
            <CardPreviewFace body={currentFace(c.face)} hideCardArt={hideArt} />
          </button>
        ))}
      </div>
    </>
  )
}
