/** Strip fragments from invites and shared positions, including old invite links. */
export const PRIVATE_PAGES = 'friends?|table|position'
const PRIVATE_PATH = new RegExp(`^/play/(${PRIVATE_PAGES})(/|$)`)

export function isPrivateTablePath(pathname: string): boolean {
  return PRIVATE_PATH.test(pathname)
}

export function isPositionPath(path: string): boolean {
  return /^\/play\/position(\/|$)/.test(path)
}

const openingPath = typeof location === 'undefined' ? '' : location.pathname
export const positionDocument = isPositionPath(openingPath)
export const tableDocument = isPrivateTablePath(openingPath) && !positionDocument
