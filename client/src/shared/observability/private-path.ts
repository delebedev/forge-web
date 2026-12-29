/**
 * Private tables and linked positions carry their data in the fragment. They stay out of analytics, session
 * recording and error reporting. `public/analytics-filter.js` repeats the rule for the tracker.
 */
export function isPrivateTablePath(pathname: string): boolean {
  return /^\/play\/(friends?|table|position)(\/|$)/.test(pathname)
}
