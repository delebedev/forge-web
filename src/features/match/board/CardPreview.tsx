import type { CardView, MechanicHelp } from '@engine/state/gre-state'
import { CardMechanicHelp } from './CardMechanicHelp'
import { ComposedCardBody, cardBodyFromView } from '../../../shared/cards/ComposedCardBody'
import styles from './CardPreview.module.css'

export const HIDDEN_FACE_LABEL = 'Face down'
export const HIDDEN_FACE_HELP: MechanicHelp = {
  keyword: 'Face down',
  title: 'Face down',
  description: 'Only you can see this face. Your opponent sees a face-down card.',
}

export function CardPreview({
  card,
  hideCardArt = false,
}: {
  card: CardView | null
  hideCardArt?: boolean
}) {
  if (!card) {
    return null
  }
  // A face-down card's printed face is inspectable only when the viewer may see it.
  const hiddenFace = card.faceDown === true ? card.hiddenFace : undefined
  const shown = hiddenFace ?? card
  const concealed = shown.faceDown === true
  const mechanicHelp = concealed
    ? []
    : [...(hiddenFace ? [HIDDEN_FACE_HELP] : []), ...(shown.mechanicHelp ?? [])]
  const inspectionName = concealed
    ? 'Face-down card'
    : hiddenFace
      ? `${shown.name} (face down)`
      : shown.name
  const body = cardBodyFromView(shown)
  if (hiddenFace) {
    body.stateLabels = [HIDDEN_FACE_LABEL, ...body.stateLabels]
  }

  return (
    <aside className={styles.inspection} aria-label={`${inspectionName} inspection`}>
      <div className={styles.cardPreview}>
        {/\bDungeon\b/i.test(shown.typeLine) && shown.imageUrl && !hideCardArt ? (
          <img className={styles.dungeonPreview} src={shown.imageUrl} alt={shown.name} />
        ) : (
          <ComposedCardBody card={body} showFaceRules />
        )}
      </div>
      <CardMechanicHelp items={mechanicHelp} />
    </aside>
  )
}
