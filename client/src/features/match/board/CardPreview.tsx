import type { CardView } from '@engine/state/gre-view-types'
import { CardMechanicHelp } from './CardMechanicHelp'
import { cardPicture } from '@shared/cards/card-picture'
import { ComposedCardBody, type ComposedCardBodyModel } from '@shared/cards/ComposedCardBody'
import { inspectionModel } from './inspection'
import styles from './CardPreview.module.css'

/** The printed face used for both inspection and a fully exposed card in hand. */
export function CardPreviewFace({
  body,
  hideCardArt = false,
}: {
  body: ComposedCardBodyModel
  hideCardArt?: boolean
}) {
  return (
    <div className={styles.cardPreview}>
      {/\bDungeon\b/i.test(body.typeLine) && body.imageUrl && !hideCardArt ? (
        <img className={styles.dungeonPreview} src={cardPicture(body.imageUrl)} alt={body.name} />
      ) : (
        <ComposedCardBody card={body} showFaceRules />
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
  const { name, body, mechanicHelp } = inspectionModel(card, replay, offers)

  return (
    <aside className={styles.inspection} aria-label={`${name} inspection`}>
      <CardPreviewFace body={body} hideCardArt={hideCardArt} />
      <CardMechanicHelp items={mechanicHelp} inline={inline} />
    </aside>
  )
}
