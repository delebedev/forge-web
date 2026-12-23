import { seatName, type Scene } from './projection'

/** Read the current draft. There is no prediction of damage or legal blocks here. */
export function combatSummary(scene: Scene): string[] {
  if (scene.phase === 'attack') {
    const counts = new Map<number | 'opponent', number>()
    for (const { selected, to } of scene.attackOptions) {
      if (selected && to) {
        counts.set(to, (counts.get(to) ?? 0) + 1)
      }
    }
    return Array.from(counts, ([id, count]) => {
      const seat = scene.seats.find((s) => s.player.seatId === id)
      const name =
        id === 'opponent'
          ? scene.rival
          : seat
            ? seatName(seat)
            : [
                ...scene.enemySupports,
                ...scene.attackers,
                ...scene.ownSupports,
                ...scene.blockers,
              ].find((c) => c.id === id)?.name
      return count + (count === 1 ? ' attacker' : ' attackers') + (name ? ' → ' + name : '')
    })
  }
  if (scene.phase !== 'block') {
    return []
  }
  const attacks = scene.attackers.filter(
    (card) =>
      card.attacking &&
      (!scene.seats.length ||
        card.attackTargetId === scene.viewerSeatId ||
        scene.legal.some(([, to]) => to === card.id)),
  )
  const lines = attacks.map((card) => {
    const count = scene.pairs.filter(([, to]) => to === card.id).length
    return (
      card.name + ' · ' + (count ? count + (count === 1 ? ' blocker' : ' blockers') : 'Unblocked')
    )
  })
  if (lines.length <= 3) {
    return lines
  }
  const blocked = attacks.filter((c) => scene.pairs.some(([, to]) => to === c.id)).length
  return [
    blocked + ' of ' + attacks.length + ' attackers blocked',
    attacks.length - blocked + ' unblocked',
  ]
}
