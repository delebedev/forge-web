import type { Card } from './cards'
import type { Scene } from './projection'

export function defenceStatus(scene: Pick<Scene, 'pairs' | 'promptKind'>, attacker: Card) {
  const count = scene.pairs.filter(([, to]) => to === attacker.id).length
  // An open draft owns its assignments. Once confirmed, a creature remains blocked
  // even if its blockers leave combat.
  const blocked = count > 0 || (scene.promptKind !== 'blockers' && !!attacker.view.blocked)
  if (!blocked) {
    return { count, kind: 'attack' } as const
  }
  const trample = [...attacker.keywords, ...attacker.granted].some(
    (keyword) => keyword.toLowerCase() === 'trample',
  )
  return { count, kind: trample ? 'trample' : 'blocked' } as const
}

type CombatScene = Pick<
  Scene,
  'attackers' | 'blockers' | 'viewerSeatId' | 'opponentSeatId' | 'seats' | 'pairs' | 'promptKind'
>

/** An attack keeps its declared destination while assignments are drafted or resolve. */
export function attackRoutes(scene: CombatScene) {
  return [...scene.attackers, ...scene.blockers].flatMap((attacker) => {
    const target = attacker.attackTargetId
    if (!attacker.attacking || attacker.phasedOut || !target) {
      return []
    }
    const { kind } = defenceStatus(scene, attacker)
    if (kind === 'blocked') {
      return []
    }
    const to =
      target === scene.viewerSeatId
        ? 'self'
        : !scene.seats.length && target === scene.opponentSeatId
          ? 'opponent'
          : target
    return [{ kind, from: attacker.id, to, own: scene.blockers.includes(attacker) }] as const
  })
}
