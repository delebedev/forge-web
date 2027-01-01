import { teamTable, type TableState } from '@contract/table-wire'
import { useBoardSnapshot } from '@engine/runtime/hooks'
import { ConfirmDialog } from '@shared/ui/ConfirmDialog'
import { isHost, seatAt } from './TableFrame'
import type { TableSession } from './session'

/** What a person is about to do, and the moment they asked: a later game must not inherit it. */
export type Ask = { game: number; running: boolean } & AskFor
export type AskFor =
  | { act: 'concede' | 'stop' }
  | { act: 'leave'; discard?: string }
  | { act: 'remove'; seat: number; name: string }

export function askNow(table: TableState, what: AskFor): Ask {
  return { ...what, game: table.game, running: table.stage !== 'lobby' }
}

/** Whether the question still fits the table. */
export function askHolds(ask: Ask, table: TableState): boolean {
  if (ask.game !== table.game || ask.running !== (table.stage !== 'lobby')) {
    return false
  }
  if (ask.act !== 'remove') {
    return true
  }
  const seat = seatAt(table, ask.seat)
  return (
    seat?.kind === 'person' &&
    seat.name === ask.name &&
    !seat.left &&
    !(ask.running && seat.connected)
  )
}

type Question = { title: string; text: string; confirm: string; cancel: string }

/**
 * How the game ends if this seat drops out of it, or undefined if the others play on. A game needs
 * two players, one of them a person. `out` holds the players who already lost.
 */
function endsWithout(table: TableState, gone: number, out: readonly number[]): string | undefined {
  if (table.format === 'commander-archenemy') {
    return 'All three heroes lose the game.'
  }
  if (table.format === 'commander-2hg') {
    return 'Their teammate loses too.'
  }
  const rest = table.seats.filter(
    ({ seat, player, left }) => seat !== gone && player !== null && !left && !out.includes(player),
  )
  const [last] = rest
  if (last && rest.length === 1) {
    return last.seat === table.you ? 'You win the game.' : `${last.name} wins the game.`
  }
  return rest.some(({ kind }) => kind === 'person')
    ? undefined
    : 'No other person is still playing, so the game ends.'
}

export function question(ask: Ask, table: TableState, out: readonly number[] = []): Question {
  const teamLoss =
    table.format === 'commander-archenemy'
      ? 'All three heroes lose this game.'
      : 'You and your teammate lose this game.'
  if (ask.act === 'concede') {
    const ends = endsWithout(table, table.you, out)
    return {
      title: 'Concede this game?',
      text: teamTable(table.format)
        ? `${teamLoss} You keep your seat for the next one.`
        : ends
          ? `You lose this game. ${ends} You keep your seat for the next one.`
          : 'You lose this game and the others play on. You keep your seat and can keep watching.',
      confirm: 'Concede game',
      cancel: 'Keep playing',
    }
  }
  if (ask.act === 'stop') {
    return {
      title: 'Stop the game for everyone?',
      text: 'The game ends without a winner. Everyone keeps their seat and goes back to the table.',
      confirm: 'Stop game',
      cancel: 'Keep playing',
    }
  }
  if (ask.act === 'remove') {
    return {
      title: `Remove ${ask.name}?`,
      text: ask.running
        ? `${ask.name} is not connected. They lose this game and their seat. ${endsWithout(table, ask.seat, out) ?? 'The others play on.'}`
        : `${ask.name} loses their seat, and seat ${ask.seat} opens for someone else.`,
      confirm: `Remove ${ask.name}`,
      cancel: 'Cancel',
    }
  }
  const loss = ask.act === 'leave' && ask.discard ? ` ${ask.discard}` : ''
  if (isHost(table)) {
    return {
      title: 'Close the table for everyone?',
      text: ask.running
        ? 'The game runs in your browser. It ends without a winner, and everyone loses their seat.'
        : 'Everyone loses their seat, and the invite link stops working.' + loss,
      confirm: 'Close table',
      cancel: 'Stay',
    }
  }
  return {
    title: 'Leave the table?',
    text: ask.running
      ? teamTable(table.format)
        ? `You give up your seat for good. ${teamLoss}`
        : 'You give up your seat for good. If you are still in the game, you lose it, and you can’t come back to it.'
      : 'You give up your seat, and someone else can take it.' + loss,
    confirm: 'Leave table',
    cancel: 'Stay',
  }
}

export function TableDialog({
  ask,
  table,
  session,
  connected,
  onClose,
}: {
  ask: Ask
  table: TableState
  session: TableSession
  connected: boolean
  onClose: () => void
}) {
  const { seatBoards, viewer, opponent } = useBoardSnapshot()
  const players = seatBoards?.map(({ player }) => player) ?? [viewer, opponent]
  const out = players.flatMap((player) => (player?.eliminated ? [player.seatId] : []))
  function act() {
    onClose()
    if (ask.act === 'remove') {
      session.remove(ask.seat)
    } else if (ask.act === 'concede') {
      session.concede()
    } else if (ask.act === 'stop') {
      session.stopGame()
    } else {
      session.leave()
    }
  }
  return (
    <ConfirmDialog
      {...question(ask, table, out)}
      onClose={onClose}
      disabled={!connected && ask.act !== 'leave'}
      onConfirm={act}
    />
  )
}
