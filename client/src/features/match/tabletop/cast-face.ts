import { ActionType as Action } from '@engine/generated/gre'
import type { OfferMenu } from './casting'
import type { Card } from './cards'

// Sort complete offers so prices and action keys stay with the printed side.
export function castFace(card: Card, offer: OfferMenu['offers'][number]) {
  const face = offer.face ?? card.face
  const type = offer.actionType
  const other =
    type === Action.CastAdventure || type === Action.CastOmen || type === Action.CastRight
  // Split casts use the group; CastAdventure selects its face by type.
  const faces = face.layout === 'split' ? face.faces : face.layout === 'room' ? face.doors : []
  const group = type === Action.CastAdventure ? undefined : offer.action.grpId
  const offered = group && faces.find((f) => f.grpId === group)
  const part =
    offered ||
    (face.layout === 'split' && (other || type === Action.CastLeft)
      ? face.faces[other ? 1 : 0]
      : face.layout === 'room' && (type === Action.CastLeftRoom || type === Action.CastRightRoom)
        ? face.doors[type === Action.CastRightRoom ? 1 : 0]
        : face.layout === 'two-faced' && (type === Action.CastMdfc || type === Action.PlayMdfc)
          ? face.reverseFace
          : undefined)
  // A fused spell follows both halves. Preserve engine order within each side.
  const order =
    type === Action.CastAdventure
      ? -1
      : type === Action.CastMdfc || type === Action.PlayMdfc
        ? 1
        : part
          ? faces.indexOf(part)
          : face.layout === 'split' && face.mode === 'Split'
            ? faces.length
            : 0
  return { offer, face, part, order }
}
