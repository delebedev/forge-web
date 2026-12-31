import { ZoneType } from '@engine/generated/gre'
import { actionVerb } from '@engine/state/game-events'
import type { LegalAction } from '@engine/state/gre-view-types'

export type OfferKind = { action: Pick<LegalAction, 'actionType' | 'zoneType'> }

function playsCard(actionType: number) {
  const verb = actionVerb(actionType)
  return verb === 'Play' || verb === 'Cast'
}

export function isHandAbility(offer: OfferKind | undefined) {
  return offer?.action.zoneType === ZoneType.Hand && !playsCard(offer.action.actionType)
}

export function offersChoice(offers: readonly OfferKind[]) {
  return offers.length > 1 || isHandAbility(offers[0])
}

export function dropLabel(offers: readonly OfferKind[], name: string) {
  if (offersChoice(offers)) {
    return 'Release to choose an action'
  }
  const offer = offers[0]
  return offer && playsCard(offer.action.actionType)
    ? 'Release to play ' + name
    : 'Release to use ' + name
}
