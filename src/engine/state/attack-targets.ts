import type { CardView } from './gre-view-types'

/**
 * Ties each attacker to the permanent it attacks, from its `attackInfo.targetId`: the attacker
 * names a planeswalker or battle target, and that target counts its attackers. An attack on a
 * player is the default and is left unmarked.
 */
export function withAttackTargets(sides: readonly CardView[][]): CardView[][] {
  const cards = sides.flat()
  const byId = new Map(cards.map((card) => [card.instanceId, card]))
  return sides.map((side) =>
    side.map((card) => {
      const target = card.attacking ? byId.get(card.attackTargetId ?? 0) : undefined
      const attackers = cards.filter(
        (attacker) => attacker.attacking && attacker.attackTargetId === card.instanceId,
      ).length
      return target || attackers > 0
        ? {
            ...card,
            ...(target
              ? { attackTargetName: target.faceDown ? 'a face-down permanent' : target.name }
              : {}),
            ...(attackers > 0 ? { attackedBy: attackers } : {}),
          }
        : card
    }),
  )
}
