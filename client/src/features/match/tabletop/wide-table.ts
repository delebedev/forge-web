/** The room the desktop table needs. On its own, so that a page can ask without downloading the board. */
export const WIDE_TABLE_QUERY = '(min-width: 920px) and (min-height: 590px)'
export const LANDSCAPE_TABLE_QUERY = '(orientation: landscape) and (max-height: 589px)'

/** Geometry only. A wide table can still use touch input and installed-app insets. */
export type BoardLayout = 'table' | 'landscape' | 'reach'

export function boardLayout(wide: MediaQueryList, landscape: MediaQueryList): BoardLayout {
  return wide.matches ? 'table' : landscape.matches ? 'landscape' : 'reach'
}
