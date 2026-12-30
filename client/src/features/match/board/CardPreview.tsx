import { currentFace, printedFace, hasSideSpell } from '@shared/cards/card-faces'
import type { CardView } from '@engine/state/gre-view-types'
import { counterIcon } from '@shared/cards/mana'
import { CardReading } from '@shared/cards/CardReading'
import { cardPicture } from '@shared/cards/card-picture'
import {
  ComposedCardBody,
  type CardReadingSize,
  type ComposedCardBodyModel,
} from '@shared/cards/ComposedCardBody'
import { inspectionModel } from './inspection'
import styles from './CardPreview.module.css'

/** The printed face used for both inspection and a fully exposed card in hand. */
export function CardPreviewFace({
  body,
  readingSize,
  hideCardArt = false,
}: {
  body: ComposedCardBodyModel
  readingSize?: CardReadingSize
  hideCardArt?: boolean
}) {
  return (
    <div className={styles.cardPreview}>
      {/\bDungeon\b/i.test(body.typeLine) && body.artwork && !hideCardArt ? (
        <img
          className={styles.dungeonPreview}
          src={cardPicture(body.artwork.imageUrl)}
          alt={body.name}
        />
      ) : (
        <ComposedCardBody card={body} readingSize={readingSize} showFaceRules />
      )}
    </div>
  )
}

export function CardPreview({
  card,
  hideCardArt = false,
  replay = false,
  offers,
  inline = false,
}: {
  card: CardView | null
  hideCardArt?: boolean
  /** A replay viewer is not necessarily the recorded seat. */
  replay?: boolean
  /** Labels of the actions a click on this card takes, when the card itself cannot show them. */
  offers?: string[]
  inline?: boolean
}) {
  if (!card) {
    return null
  }
  const { shown, name, body, mechanicHelp } = inspectionModel(card, replay, offers)
  const related =
    inline || card.faceDown
      ? undefined
      : body.layout === 'two-faced' &&
          (card.faceLayout === 'Modal' || card.faceLayout === 'Transform')
        ? body.reverseFace
        : body.layout === 'split' && hasSideSpell(body.mode)
          ? body.faces[1]
          : undefined
  const counters = card.counters?.filter(
    (c) =>
      !(body.layout === 'planeswalker' && c.name === 'Loyalty') &&
      !(body.layout === 'battle' && c.name === 'Defense'),
  )

  return (
    <CardReading
      key={shown.grpId}
      name={name}
      help={mechanicHelp}
      detailsPending={!shown.faceDown && (shown.detailsPending || shown.rulesUnavailable)}
      outerScroll={!inline}
    >
      <div className={styles.face}>
        <CardPreviewFace
          body={related ? currentFace(body) : body}
          readingSize="readable"
          hideCardArt={hideCardArt}
        />
        {!card.faceDown && !!counters?.length && (
          <div className={styles.counters}>
            {counters.map((c) => {
              const icon = counterIcon(c.name)
              return (
                <span
                  key={c.type}
                  data-tone={c.name}
                  aria-label={`${c.count} ${c.name} counter${c.count === 1 ? '' : 's'}`}
                >
                  {icon ? <i aria-hidden="true" className={icon} /> : c.name} {c.count}
                </span>
              )
            })}
          </div>
        )}
      </div>
      {related && (
        <details key={card.instanceId}>
          <summary>{related.name}</summary>
          <CardPreviewFace
            body={printedFace(body, related)}
            readingSize="readable"
            hideCardArt={hideCardArt}
          />
        </details>
      )}
    </CardReading>
  )
}
