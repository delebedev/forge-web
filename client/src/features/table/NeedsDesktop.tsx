import { desktopBrowser } from '@engine/worker/browser-runtime'
import { TableFrame, TableMessage } from './TableFrame'

/** Checked before anything connects, so a phone or tablet never takes a seat. */
export function isDesktop(): boolean {
  return desktopBrowser()
}

export function NeedsDesktop() {
  return (
    <TableFrame>
      <TableMessage title="Tables need a desktop browser">
        <p>
          Phones and tablets can’t join a private table yet. Open this page on a computer instead.
          You haven’t taken a seat.
        </p>
      </TableMessage>
    </TableFrame>
  )
}
