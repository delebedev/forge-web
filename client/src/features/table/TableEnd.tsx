import { Button } from '@shared/ui/Button'
import { TableMessage } from './TableFrame'
import type { TableEnd as End } from './session'

type Ending = {
  title: string
  text: string
  /** The label of a button that loads this page, and so its invite link, again. */
  again?: string
  /** Whether opening another table is a way on. */
  open?: boolean
}

const hostUnavailable = {
  title: 'Host unavailable',
  text: 'The host may be away or may have closed the table.',
}

export function WaitingForHost() {
  return (
    <>
      <p role="status">{hostUnavailable.text} Forge will keep trying.</p>
      <a className="public-primary" href="/play/friends">
        Play with friends
      </a>
    </>
  )
}

export function ending(end: End, host: boolean): Ending {
  switch (end) {
    case 'hostUnavailable':
      return { ...hostUnavailable, again: 'Try again', open: true }
    case 'hostLeft':
      return host
        ? {
            title: 'Your table is closed',
            text: 'It ended for everyone, and its invite link no longer works.',
            open: true,
          }
        : {
            title: 'The host left',
            text: 'The table ran in their browser, so it closed. Ask them for a new link or open your own table.',
            open: true,
          }
    case 'gone':
      return {
        title: 'This table is closed',
        text: 'The invite link is old or incomplete. Ask the host for a new one.',
        open: true,
      }
    case 'restart':
      return {
        title: 'Forge Web restarted',
        text: 'The restart closed every table. Open a new one and send the new link.',
        open: true,
      }
    case 'full':
      return {
        title: 'This table is full',
        text: 'Every seat is taken or closed. Ask the host to open one, then try again.',
        again: 'Try again',
      }
    case 'started':
      return {
        title: 'The game has started without you',
        text: 'You have no seat in it. You can join when it ends and a seat opens.',
        again: 'Try again',
      }
    case 'removed':
      return {
        title: 'The host removed you',
        text: 'You no longer have a seat at this table. You can open your own.',
        open: true,
      }
    case 'elsewhere':
      return {
        title: 'You opened this table on another page',
        text: 'Your seat is there now. You can close this page, or move your seat back here.',
        again: 'Use this page',
      }
    case 'hosting':
      return {
        title: 'This is your own table',
        text: 'It is open in another tab, where the game runs. Go back to that tab, and send this link to your friends.',
      }
    case 'left':
      return {
        title: host ? 'Your table is closed' : 'You left the table',
        text: host
          ? 'It ended for everyone, and its invite link no longer works.'
          : 'Your seat is free for someone else.',
        open: true,
      }
    case 'leaving':
      return {
        title: host ? 'Closing your table' : 'Leaving the table',
        text: 'You lost the connection, so the table does not know yet. Keep this page open until it does.',
      }
    case 'protocol':
      return {
        title: 'This page is out of date',
        text: 'Forge Web was updated while it was open. Reload the page to join the table.',
        again: 'Reload page',
      }
    case 'lost':
      return {
        title: 'The connection is lost',
        text: 'This page could not reach the table again. Check your network, then try again.',
        again: 'Try again',
      }
  }
}

export function TableEnd({ end, host }: { end: End; host: boolean }) {
  const { title, text, again, open } = ending(end, host)
  return (
    <TableMessage title={title}>
      <p>{text}</p>
      {again && <Button onClick={() => location.reload()}>{again}</Button>}
      {open && (
        <a className="public-primary" href="/play/friends">
          {end === 'hostUnavailable' ? 'Play with friends' : 'Open a new table'}
        </a>
      )}
    </TableMessage>
  )
}
