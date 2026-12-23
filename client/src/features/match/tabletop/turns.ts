import { ActionType, type DamageRecipient } from '@engine/generated/gre'
import type { BoardSnapshot } from '@engine/runtime/snapshot'

export function opposingZones(board: BoardSnapshot, zone: 'battlefield' | 'graveyard' | 'exile') {
  if (board.seatBoards?.length) {
    return board.seatBoards.filter((s) => !s.player.isViewer).flatMap((s) => s[zone])
  }
  return zone === 'battlefield'
    ? board.opponentBattlefield
    : zone === 'graveyard'
      ? board.opponentGraveyard
      : board.opponentExile
}

export function turnDecision(board: BoardSnapshot, mode: 'play' | 'replay' | 'watch') {
  const { prompt } = board
  if (board.gameOver) {
    return 'done'
  }
  if (mode === 'watch') {
    return 'watch'
  }
  if (prompt?.kind === 'mulligan') {
    return 'mulligan'
  }
  if (prompt?.kind === 'group' && prompt.mulliganBottom != null) {
    return 'bottom'
  }
  // The deal is the position under review. A generic prompt would cover the hand.
  if (mode === 'replay') {
    return 'watch'
  }
  if (prompt?.kind === 'targets') {
    const visible = new Set(
      [
        ...board.battlefield,
        ...opposingZones(board, 'battlefield'),
        ...board.stack,
        ...board.hand,
      ].map((c) => c.instanceId),
    )
    if (
      // When two roles can refer to the same object a tap is ambiguous.
      new Set(prompt.candidates.map((c) => Number(!!c.isPlayer) + '/' + c.targetInstanceId))
        .size !== prompt.candidates.length ||
      prompt.candidates.some((c) => !c.isPlayer && !visible.has(c.targetInstanceId))
    ) {
      return 'choice'
    }
    return 'target'
  }
  if (
    prompt?.kind === 'selectN' &&
    !prompt.automaticAction &&
    ((!prompt.canCancel &&
      board.hand.length <= 7 &&
      prompt.selectNCandidates.every((c) =>
        board.hand.some((h) => h.instanceId === c.instanceId),
      )) ||
      (prompt.canCancel &&
        prompt.minSelect === 1 &&
        prompt.maxSelect === 1 &&
        prompt.selectNCandidates.length > 0 &&
        prompt.selectNCandidates.every(
          (c) =>
            !c.staticChoice &&
            (c.weight ?? 1) === 1 &&
            board.battlefield.some((b) => b.instanceId === c.instanceId),
        )))
  ) {
    return 'select'
  }
  if (prompt?.kind === 'assignDamage' && !prompt.asksIgnoreBlockers) {
    return 'damage'
  }
  if (prompt?.kind === 'attackers') {
    // Stick with the full prompt if two offers would share one tap target.
    const seen = new Set<string>()
    const visible = new Set(
      [...board.battlefield, ...opposingZones(board, 'battlefield')].map((c) => c.instanceId),
    )
    for (const a of prompt.attackers) {
      const to = defender(a.damageRecipient, board)
      const key = a.attackerInstanceId + '/' + to
      if (
        !to ||
        (typeof to === 'number' && !a.damageRecipient.playerSystemSeatId && !visible.has(to)) ||
        !visible.has(a.attackerInstanceId) ||
        seen.has(key)
      ) {
        return 'choice'
      }
      seen.add(key)
    }
    return 'attack'
  }
  if (prompt?.kind === 'blockers') {
    return 'block'
  }
  if (prompt?.kind === 'optionalAction') {
    return 'optional'
  }
  if (prompt) {
    return 'choice'
  }
  return board.canPass ||
    board.legalActions.some(
      (a) => a.actionType !== ActionType.None && a.actionType !== ActionType.Pass,
    )
    ? 'priority'
    : 'watch'
}

// GRE uses the same permanent field for planeswalkers and battles.
function defender(recipient: DamageRecipient, board: BoardSnapshot) {
  if (
    recipient.playerSystemSeatId &&
    board.seatBoards?.some((s) => s.player.seatId === recipient.playerSystemSeatId)
  ) {
    return recipient.playerSystemSeatId
  }
  if (recipient.playerSystemSeatId && recipient.playerSystemSeatId === board.opponent?.seatId) {
    return 'opponent' as const
  }
  return recipient.planeswalkerInstanceId || undefined
}

export function turnFacts(board: BoardSnapshot) {
  const attackers = board.prompt?.kind === 'attackers' ? board.prompt.attackers : []
  return {
    canAttackAll:
      attackers.length > 0 &&
      new Set(attackers.map((a) => a.attackerInstanceId)).size === attackers.length &&
      new Set(attackers.map((a) => a.damageRecipientKey)).size === 1 &&
      attackers.some((a) => !a.selected),
    attackOptions: attackers.map((a) => ({
      from: a.attackerInstanceId,
      to: defender(a.damageRecipient, board),
      key: a.damageRecipientKey,
      selected: a.selected,
    })),
    attackable: attackers.map((a) => a.attackerInstanceId),
    attacking: attackers.filter((a) => a.selected).map((a) => a.attackerInstanceId),
  }
}
