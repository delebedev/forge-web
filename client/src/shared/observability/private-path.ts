/**
 * Private tables and linked positions carry their data in the fragment. They stay out of analytics, session
 * recording and error reporting. `public/analytics-filter.js` repeats the rule for the tracker.
 */
export function isPrivateTablePath(pathname: string): boolean {
  return /^\/play\/(friends?|table|position)(\/|$)/.test(pathname)
}

/** A private document stays private even when the address bar shows Decks. */
export const privateDocument =
  typeof location !== 'undefined' && isPrivateTablePath(location.pathname)
