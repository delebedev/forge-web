import { TableCodeSchema } from '@contract/table-wire'

/** A manually pasted invite can open only this site's private table or draft lobby. */
export function pastedTableInvite(text: string, origin: string): string | null {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    return null
  }
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    !/^\/play\/table\/?$/.test(url.pathname) ||
    (url.search !== '' && url.search !== '?pod') ||
    !TableCodeSchema.shape.code.safeParse(url.hash.slice(1)).success
  ) {
    return null
  }
  return '/play/table' + url.search + url.hash
}
