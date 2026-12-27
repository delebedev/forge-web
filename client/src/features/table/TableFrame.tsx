import type { ReactNode } from 'react'
import { seatsFor, type TableFormat, type TableSeat, type TableState } from '@contract/table-wire'
import '@shell/public-theme.css'
import styles from './Table.module.css'

/** The page around everything but the board. */
const FORMAT_NAMES: Record<TableFormat, string> = {
  commander: 'Commander',
  constructed: 'Constructed',
  draft: 'Draft',
}

export function TableFrame({
  format,
  action,
  children,
}: {
  format?: TableFormat
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <main className={'public-theme ' + styles.page}>
      <header className={styles.bar}>
        <span className={styles.brand}>
          <img src="/icon-512.svg" alt="" width="32" height="32" />
          Forge Web
        </span>
        <span>
          Private table
          {format && ` · ${FORMAT_NAMES[format]}`}
        </span>
        {action ?? <a href="/play/game">Play solo</a>}
      </header>
      <div className={styles.panel}>{children}</div>
    </main>
  )
}

/** One thing in the middle of the page: a wait, an ending, a requirement. */
export function TableMessage({
  title,
  children,
  waiting = false,
}: {
  title: string
  children?: ReactNode
  waiting?: boolean
}) {
  return (
    <div className={styles.message} role={waiting ? 'status' : undefined}>
      <h1>{title}</h1>
      {children}
    </div>
  )
}

export function seatAt(table: TableState, seat: number): TableSeat | undefined {
  return table.seats.find((entry) => entry.seat === seat)
}

export function isHost(table: TableState | null): boolean {
  return !!table && !!seatAt(table, table.you)?.host
}

/** The host's name, or a word for them before the table is known. */
export function hostName(table: TableState | null): string {
  return table?.seats.find(({ host }) => host)?.name ?? 'the host'
}

/** People in the running game whose browser is not connected. */
export function awayPlayers(table: TableState): TableSeat[] {
  return table.seats.filter(
    ({ kind, connected, left, player, seat }) =>
      kind === 'person' && !connected && !left && player !== null && seat !== table.you,
  )
}

/** Seats 3 and 4 of a table for two do not exist for its players. */
export function seatsShown(table: TableState): TableSeat[] {
  return table.seats.slice(0, seatsFor(table.format))
}
