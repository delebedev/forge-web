/**
 * Private tables and linked positions carry their data in the fragment. They stay out of custom
 * events and error reporting. `public/analytics-filter.js` lets a table send page views and the
 * player's own game;
 * `session-replay.ts` keeps its lobby, and cuts the fragment of every page named here.
 * Old invites can still reach a 404 with a code in the address.
 */
export const PRIVATE_PAGES = 'friends?|table|position'
const PRIVATE_PATH = new RegExp(`^/play/(${PRIVATE_PAGES})(/|$)`)

export function isPrivateTablePath(pathname: string): boolean {
  return PRIVATE_PATH.test(pathname)
}

/** A private document stays private even when the address bar shows Decks. */
export const privateDocument =
  typeof location !== 'undefined' && isPrivateTablePath(location.pathname)
