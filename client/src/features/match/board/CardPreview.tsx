import type { CardView } from '@engine/state/gre-view-types'
import { CardMechanicHelp } from './CardMechanicHelp'
import { ComposedCardBody } from '@shared/cards/ComposedCardBody'
import { inspectionModel } from './inspection'
import styles from './CardPreview.module.css'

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

  return (
    <aside className={styles.inspection} aria-label={`${name} inspection`}>
      <div className={styles.cardPreview}>
        {/\bDungeon\b/i.test(shown.typeLine) && shown.imageUrl && !hideCardArt ? (
          <img className={styles.dungeonPreview} src={shown.imageUrl} alt={shown.name} />
        ) : (
          <ComposedCardBody card={body} showFaceRules />
        )}
      </div>
      <CardMechanicHelp items={mechanicHelp} inline={inline} />
    </aside>
  )
}
