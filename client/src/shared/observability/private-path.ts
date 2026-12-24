/**
 * Pages of a private table, whose link carries its code. They stay out of analytics, session
 * recording and error reporting. `public/analytics-filter.js` repeats the rule for the tracker.
 */
export function isPrivateTablePath(pathname: string): boolean {
  return /^\/play\/(friends?|table)(\/|$)/.test(pathname)
}
