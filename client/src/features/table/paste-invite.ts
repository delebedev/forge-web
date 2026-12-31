import { TableCodeSchema } from '@contract/table-wire'
import { ForwardCodeSchema } from '@contract/forward-wire'

/** A pod and its reserved duels always use the original invitation format. */
export function validInviteCode(code: string, pod: boolean): boolean {
  return (
    TableCodeSchema.shape.code.safeParse(code).success ||
    (!pod && ForwardCodeSchema.safeParse(code).success)
  )
}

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
    !validInviteCode(url.hash.slice(1), url.search === '?pod')
  ) {
    return null
  }
  return '/play/table' + url.search + url.hash
}
