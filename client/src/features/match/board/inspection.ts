import type { CardView, MechanicHelp } from '@engine/state/gre-view-types'
import type { ComposedCardBodyModel } from '@shared/cards/ComposedCardBody'
import { cardReadingModel } from '@shared/cards/CardReading'

export const HIDDEN_FACE_LABEL = 'Face down'
export const OWN_HIDDEN_FACE_NOTE =
  'Only you can see this face. Your opponent sees a face-down card.'
export const HIDDEN_FACE_NOTE = 'Hidden from the opponent.'

type InspectionModel = {
  shown: CardView
  name: string
  body: ComposedCardBodyModel
  mechanicHelp: MechanicHelp[]
}

function activationHelp(card: CardView): MechanicHelp[] {
  if (card.phasedOut || card.faceDown) {
    return []
  }
  const rows: MechanicHelp[] = []
  const count = card.loyaltyActivationsRemaining
  if (count != null) {
    rows.push({
      keyword: 'Loyalty',
      title: 'Loyalty abilities',
      description: `${count} ${count === 1 ? 'activation' : 'activations'} left this turn.`,
    })
  }
  for (const { text, usesRemaining } of card.limitedAbilities ?? []) {
    rows.push({
      keyword: 'Activated ability',
      title:
        usesRemaining === 0
          ? 'Already used'
          : `${usesRemaining} ${usesRemaining === 1 ? 'use' : 'uses'} left`,
      description: text,
    })
  }
  for (const { text, from } of card.grantedRules ?? []) {
    rows.push({
      keyword: 'Granted ability',
      title: from && from !== card.name ? `From ${from}` : 'Gained ability',
      description: text,
    })
  }
  return rows
}

/** A face-down card's printed face is inspectable only when the projection supplies it. */
export function inspectionModel(
  card: CardView,
  replay: boolean,
  offers: string[] = [],
): InspectionModel {
  const hiddenFace = card.faceDown === true ? card.hiddenFace : undefined
  if (!hiddenFace) {
    const concealed = card.faceDown === true
    const { body, help } = cardReadingModel(card)
    return {
      shown: card,
      name: concealed ? 'Face-down card' : card.name,
      body,
      mechanicHelp: concealed ? [] : [...activationHelp(card), ...help],
    }
  }
  const { body, help } = cardReadingModel(hiddenFace)
  const note: MechanicHelp = {
    keyword: HIDDEN_FACE_LABEL,
    title: HIDDEN_FACE_LABEL,
    description: !replay && card.hiddenFaceSoleViewer ? OWN_HIDDEN_FACE_NOTE : HIDDEN_FACE_NOTE,
  }
  return {
    shown: hiddenFace,
    name: `${hiddenFace.name} (face down)`,
    body: { ...body, stateLabels: [HIDDEN_FACE_LABEL, ...body.stateLabels] },
    mechanicHelp: [
      ...offers.map((title) => ({ keyword: HIDDEN_FACE_LABEL, title, description: '' })),
      note,
      ...help,
    ],
  }
}
