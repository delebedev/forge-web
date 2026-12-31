import { seatName, type Scene } from './projection'
import { defenceStatus } from './attack-routes'

type SummaryLine = { text: string; settled?: boolean }
type ThreatGroup = {
  name: string
  status: string
  settled: boolean
  targets: Map<number | undefined, { name?: string; copies: number }>
}

/** Read the displayed assignments without predicting damage or legal blocks. */
export function combatSummary(scene: Scene): SummaryLine[] {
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
      return {
        text: count + (count === 1 ? ' attacker' : ' attackers') + (name ? ' → ' + name : ''),
      }
    })
  }
  if (scene.phase !== 'block' && (scene.myTurn || scene.step !== 'DeclareBlock')) {
    return []
  }
  const attacks = scene.attackers.filter(
    (card) =>
      card.attacking &&
      !card.phasedOut &&
      (!scene.seats.length ||
        card.attackTargetId === scene.viewerSeatId ||
        scene.ownSupports.some((target) => target.id === card.attackTargetId) ||
        scene.legal.some(([, to]) => to === card.id)),
  )
  const groups = new Map<string, ThreatGroup>()
  for (const card of attacks) {
    const { count, kind } = defenceStatus(scene, card)
    const assignment = count
      ? count + (count === 1 ? ' blocker' : ' blockers')
      : kind === 'attack'
        ? 'Unblocked'
        : 'Blocked'
    const status = assignment + (kind === 'trample' ? ' · Trample' : '')
    const key = JSON.stringify([card.name, status])
    const group: ThreatGroup = groups.get(key) ?? {
      name: card.name,
      status,
      settled: kind === 'blocked',
      targets: new Map(),
    }
    const target = group.targets.get(card.attackTargetId) ?? {
      name: card.attackTargetId === scene.viewerSeatId ? 'You' : card.attackTarget,
      copies: 0,
    }
    target.copies++
    group.targets.set(card.attackTargetId, target)
    groups.set(key, group)
  }
  return [...groups.values()]
    .sort((a, b) => Number(a.settled) - Number(b.settled))
    .flatMap(({ name, status, settled, targets }) =>
      Array.from(targets.values(), (target) => {
        const copies = target.copies > 1 ? ' ×' + target.copies : ''
        const destination = targets.size > 1 && target.name ? ' → ' + target.name : ''
        return { text: name + copies + ' · ' + status + destination, settled }
      }),
    )
}

export function showCombatSummary(lines: HTMLElement, combat: SummaryLine[]) {
  for (const { text, settled } of combat) {
    const row = document.createElement('p')
    row.textContent = text
    row.toggleAttribute('data-settled', !!settled)
    lines.append(row)
  }
}
