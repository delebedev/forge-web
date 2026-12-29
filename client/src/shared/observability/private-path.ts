/**
 * Private tables and linked positions carry their data in the fragment. They stay out of custom
 * events and error reporting. `public/analytics-filter.js` lets a table send page views;
 * `session-replay.ts` keeps its lobby, without the fragment.
 */
export function isPrivateTablePath(pathname: string): boolean {
  return /^\/play\/(friends?|table|position)(\/|$)/.test(pathname)
}

/** A private document stays private even when the address bar shows Decks. */
export const privateDocument =
  typeof location !== 'undefined' && isPrivateTablePath(location.pathname)
