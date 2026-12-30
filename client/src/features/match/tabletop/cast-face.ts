import { ActionType as Action } from '@engine/generated/gre'
import type { LegalAction } from '@engine/state/gre-view-types'
import { currentFace, printedFace } from '@shared/cards/card-faces'
import type { OfferMenu } from './casting'
import type { Card } from './cards'

// Outside actions can arrive with their own face already projected. Hand actions
// can carry the parent id even when they cast the linked spell.
export function linkedCastFace(face: Card['face'], action: LegalAction, projected: boolean) {
  const { actionType: type, grpId } = action
  if (type === Action.CastAdventure || type === Action.CastOmen) {
    if (face.layout !== 'split') {
      return face
    }
    const spell = face.faces.find((f) => /\b(Adventure|Omen)\b/i.test(f.typeLine)) ?? face.faces[1]
    return spell ? printedFace(face, spell) : face
  }
  if (type === Action.CastMdfc || type === Action.PlayMdfc) {
    if (face.layout !== 'two-faced' || !face.reverseFace) {
      return face
    }
    // CastMdfc inherits the front id. Only a land play can already identify the back.
    return type === Action.PlayMdfc && projected && grpId && face.grpId === grpId
      ? currentFace(face)
      : printedFace(face, face.reverseFace)
  }
  return undefined
}

// Sort complete offers so prices and action keys stay with the printed side.
export function castFace(card: Card, offer: OfferMenu['offers'][number]) {
  const face = offer.face ?? card.face
  const type = offer.actionType
  const linked = linkedCastFace(face, offer.action, !!offer.face || !!card.outsideActions)
  if (linked) {
    const order = type === Action.CastAdventure || type === Action.CastOmen ? -1 : 1
    return { offer, face, part: linked, order }
  }
  const faces = face.layout === 'split' ? face.faces : face.layout === 'room' ? face.doors : []
  const group = offer.action.grpId
  const part =
    (group && faces.find((f) => f.grpId === group)) ||
    (type === Action.CastLeft || type === Action.CastLeftRoom
      ? faces[0]
      : type === Action.CastRight || type === Action.CastRightRoom
        ? faces[1]
        : undefined)
  // A fused spell follows both halves. Preserve engine order within each side.
  const order = part
    ? faces.indexOf(part)
    : face.layout === 'split' && face.mode === 'Split'
      ? faces.length
      : 0
  return { offer, face, part: part && printedFace(face, part), order }
}
