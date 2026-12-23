/** The people at a private table, as the board needs them. The table's page provides it around `GrePlay`. */
import { createContext, useContext } from 'react'

export interface TablePeople {
  /** Names by player number; a player without one is the computer. */
  names: ReadonlyMap<number, string>
  /** Players whose browser is not connected. The game goes on until it needs one of them. */
  away: ReadonlySet<number>
}

export const TablePeopleContext = createContext<TablePeople | null>(null)

/** Null for every other kind of match. */
export function useTablePeople(): TablePeople | null {
  return useContext(TablePeopleContext)
}
