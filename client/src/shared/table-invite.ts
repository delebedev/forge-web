/** Only an ordinary table can host other views in its document. Keep the original
 * seat (including ?as) in memory. Neither history.state nor a public URL needs the code. */
export function readTableInvite(url: Location | URL) {
  const query = new URLSearchParams(url.search)
  if (!/^\/play\/table\/?$/.test(url.pathname) || query.has('pod') || !url.hash) {
    return null
  }
  return {
    code: url.hash.slice(1),
    as: Number(query.get('as')) || 1,
    path: url.pathname + url.search + url.hash,
  }
}

export const tableInvite = typeof location === 'undefined' ? null : readTableInvite(location)
