import type { ReactNode } from 'react'
import { seatsFor, type TableFormat, type TableSeat, type TableState } from '@contract/table-wire'
import { AppShell } from '@shell/AppShell'
import '@shell/public-theme.css'
import styles from './Table.module.css'

export const FORMAT_NAMES: Record<TableFormat, string> = {
  commander: 'Commander',
  'commander-2hg': 'Two-Headed Giant',
  'commander-archenemy': 'Archenemy',
  constructed: 'Constructed',
  draft: 'Limited',
}

/** The page around everything but the board. */
export function TableFrame({
  format,
  action,
  browsing,
  children,
}: {
  format?: TableFormat
  action?: ReactNode
  browsing?: boolean
  children: ReactNode
}) {
  if (browsing) {
    return (
      <AppShell tableAction={<span className={styles.tableAction}>{action}</span>}>
        <div className={styles.panel}>{children}</div>
      </AppShell>
    )
  }
  return (
    <main className={'public-theme ' + styles.page}>
      <header className={styles.bar}>
        <span className={styles.brand}>
          <img src="/forge.svg" alt="" width="24" height="28" />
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

/** One thing in the middle of the page: an ending or a requirement. */
export function TableMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.message}>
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
