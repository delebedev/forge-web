/**
 * What the board calls the players. At a private table the table's page names everyone but the viewer. In a recorded
 * game of three or more that nobody here plays, each player goes by their commander, the near one too. Any other
 * game names nobody except in team play, where the commander identifies each computer.
 * `nameBoard` puts the names in the log and the prompt before the board is drawn. Texts the tabletop builds while
 * drawing take them from `scene.names`, through `opponentName` or `seatName` in projection.ts, and from
 * `scene.viewerName` for the near player, and a new text about a player must do the same.
 */
import type { PromptBinding } from '@engine/runtime/prompts/family'
import type { SeatBoard } from '@engine/state/gre-projection'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { GameOutcome } from '@engine/state/gre-outcome'
import { playerLabel } from '@engine/state/gre-constants'
import type { TablePeople } from '@features/match/people'
import { viewerHasDecision } from '@features/match/board/board-derive'

/** Players by seat, people and computers. A viewer who plays is left out, and stays "You". */
export type PlayerNames = ReadonlyMap<number, string>

export function playerNames(
  board: BoardSnapshot,
  people: TablePeople | null,
): PlayerNames | undefined {
  const names = people?.names ?? (teammate(board) ? commanderNames(board) : undefined)
  if (!names) {
    return
  }
  const others = [...names].filter(([id]) => id !== board.viewerSeatId)
  return new Map(
    others.map(([id, name]) => [
      id,
      !people && others.some(([otherId, other]) => otherId !== id && other === name)
        ? `Seat ${id}`
        : name,
    ]),
  )
}

/**
 * Every player by the short name of their commander, "Krenko" for "Krenko, Mob Boss", for a game nobody here plays.
 * Only a table of three or more has `seatBoards`, so a game of two names nobody.
 */
export function commanderNames(board: Pick<BoardSnapshot, 'seatBoards'>): PlayerNames {
  return new Map(
    (board.seatBoards ?? []).flatMap(({ player, commanderNames: names }) =>
      names.length ? [[player.seatId, names.map(shortName).join(' & ')]] : [],
    ),
  )
}

export function shortName(name: string): string {
  return name.split(/,| & /)[0]!
}

/** The other players still in the game. */
export function remaining(board: Pick<BoardSnapshot, 'seatBoards' | 'opponentSeatId'>): number[] {
  return board.seatBoards
    ? board.seatBoards.flatMap(({ player }) =>
        player.isViewer || player.eliminated ? [] : player.seatId,
      )
    : [board.opponentSeatId]
}

/** The other people at the table, without the computer players. */
export function otherPeople(board: Pick<BoardSnapshot, 'viewerSeatId'>, people: TablePeople) {
  return Array.from(people.names).flatMap(([id, name]) =>
    id === board.viewerSeatId || people.computers.has(id) ? [] : name,
  )
}

export function commanderLabel(seat: SeatBoard) {
  return (
    (seat.commanderNames.length ? seat.commanderNames : seat.commanders.map((c) => c.name))
      .filter(Boolean)
      .join(' & ') || 'Seat ' + seat.player.seatId
  )
}

export function teammateIds(board: Pick<BoardSnapshot, 'viewer' | 'seatBoards'>) {
  return (board.seatBoards ?? []).flatMap(({ player }) =>
    !player.isViewer && player.teamId === board.viewer.teamId ? [player.seatId] : [],
  )
}

export function teammate(board: Pick<BoardSnapshot, 'viewer' | 'seatBoards'>) {
  return board.seatBoards?.find(
    ({ player }) => !player.isViewer && player.teamId === board.viewer.teamId,
  )
}

/** Match the name on the active player's plate, including at a computer table. */
export function turnText(board: BoardSnapshot, names?: PlayerNames): string {
  const id = board.activeSeatId
  const allies = teammateIds(board)
  if (allies.length) {
    const ours = id === board.viewerSeatId || allies.includes(id)
    return ours ? 'Our turn' : allies.length === 2 ? 'Archenemy’s turn' : 'Their turn'
  }
  if (id === board.viewerSeatId) {
    return 'Your turn'
  }
  const seat = board.seatBoards?.find((s) => s.player.seatId === id)
  const name = names?.get(id) ?? (seat ? commanderLabel(seat) : 'Opponent')
  return name + '’s turn'
}

export function listNames(names: readonly string[]): string {
  return names.length < 2
    ? names.join('')
    : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]
}

/**
 * Who is away, or null while everyone still playing is connected. The game goes on until it needs them, and the
 * board only knows that it does when nobody else could act.
 */
export function awayNotice(board: BoardSnapshot, people: TablePeople): string | null {
  const left = remaining(board)
  const names = left.flatMap((id) => (people.away.has(id) ? (people.names.get(id) ?? []) : []))
  if (!names.length) {
    return null
  }
  const away = `${listNames(names)} ${names.length > 1 ? 'are' : 'is'} away.`
  // While motion plays, the board holds back the viewer's own decision too.
  if (viewerHasDecision(board) || board.presentation?.lagging) {
    return away
  }
  return `${away} The game ${names.length === left.length ? 'waits' : 'will wait'} for them.`
}

/** The winner's name, when someone else won and the board knows who. */
export function winnerName(
  board: BoardSnapshot,
  outcome: GameOutcome,
  names: PlayerNames,
): string | undefined {
  if (outcome.viewerResult === 'win' || outcome.viewerResult === 'draw') {
    return undefined
  }
  if (outcome.winningTeamId > 0 && teammate(board)) {
    const winners = board.seatBoards?.filter((s) => s.player.teamId === outcome.winningTeamId)
    return listNames((winners ?? []).map((s) => names.get(s.player.seatId) ?? commanderLabel(s)))
  }
  const winner =
    outcome.winningTeamId > 0
      ? board.seatBoards?.find((s) => s.player.teamId === outcome.winningTeamId)
      : undefined
  const left = remaining(board)
  // A result without a team still has one player left standing, once the viewer is known to be out.
  const lost = outcome.viewerResult === 'loss' || board.viewer.eliminated
  const id = winner?.player.seatId ?? (lost && left.length === 1 ? left[0] : undefined)
  return id === undefined ? undefined : names.get(id)
}

/** The log writes a player first in a line, or as the one dealt damage. A card of the same name is left alone. */
function renameLog(text: string, labels: ReadonlyMap<string, string>): string {
  return text.replace(
    /^(Seat \d+|Opponent)(?= )|(?<=damage to )(seat \d+|opponent)(?=\.$)/,
    (label) => labels.get(label.toLowerCase()) ?? label,
  )
}

function renamePrompt<V extends NonNullable<BoardSnapshot['prompt']>>(
  view: V,
  names: PlayerNames,
): V {
  const player = <C extends { name: string; instanceId: number }>(c: C, isPlayer?: boolean): C => {
    const name = isPlayer ? names.get(c.instanceId) : undefined
    return name ? { ...c, name } : c
  }
  switch (view.kind) {
    case 'targets':
      return {
        ...view,
        candidates: view.candidates.map((c) => {
          const name = c.isPlayer ? names.get(c.targetInstanceId) : undefined
          return name ? { ...c, name } : c
        }),
      }
    case 'attackers':
      return {
        ...view,
        attackers: view.attackers.map((c) => {
          const name = names.get(c.damageRecipient.playerSystemSeatId ?? 0)
          return name ? { ...c, damageRecipientName: name } : c
        }),
      }
    case 'distribution':
      return {
        ...view,
        distributionCandidates: view.distributionCandidates.map((c) => player(c, c.isPlayer)),
      }
    case 'assignDamage':
      return {
        ...view,
        damageAssigners: view.damageAssigners.map((row) => ({
          ...row,
          assignments: row.assignments.map((c) => player(c, c.isDefender)),
        })),
      }
    default:
      return view
  }
}

/** The board with the players' names in its log and its prompt. */
export function nameBoard(board: BoardSnapshot, names: PlayerNames | undefined): BoardSnapshot {
  if (!names?.size) {
    return board
  }
  const seats = board.seatBoards?.length ?? 2
  const labels = new Map(
    Array.from(names, ([id, name]) => [
      playerLabel(id, board.viewerSeatId, seats).toLowerCase(),
      name,
    ]),
  )
  return {
    ...board,
    gameLog: board.gameLog?.map((entry) => ({ ...entry, text: renameLog(entry.text, labels) })),
    prompt: board.prompt && renamePrompt(board.prompt, names),
  }
}

/** The binding for the named board. The board takes an answer only while both hold the very same prompt. */
export function nameBinding(
  binding: PromptBinding | null,
  board: BoardSnapshot,
  named: BoardSnapshot,
): PromptBinding | null {
  return binding && binding.view === board.prompt && named.prompt !== board.prompt
    ? ({ ...binding, view: named.prompt } as PromptBinding)
    : binding
}
