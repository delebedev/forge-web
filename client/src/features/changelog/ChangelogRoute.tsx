import { useLayoutEffect } from 'react'
import { ChangelogPage } from './ChangelogPage'
import { CHANGELOG_UNAVAILABLE } from './entries'

// Read before React replaces the initial HTML. Links to /changelog load the page in full, so
// every document that shows this route arrived with its entries.
const servedEntries =
  typeof document === 'undefined' ? null : document.querySelector('.changelog-entries')?.innerHTML

/** The day or month the address names, with a long day's remaining changes shown. */
function linkedEntry(): HTMLElement | null {
  const entry = document.getElementById(location.hash.slice(1))
  if (entry?.matches('.changelog-day')) {
    entry.querySelector('details')?.setAttribute('open', '')
  }
  return entry
}

export function ChangelogRoute() {
  useLayoutEffect(() => {
    linkedEntry()?.scrollIntoView()
    // The browser scrolls to later links itself.
    window.addEventListener('hashchange', linkedEntry)
    return () => window.removeEventListener('hashchange', linkedEntry)
  }, [])
  return <ChangelogPage entries={servedEntries ?? CHANGELOG_UNAVAILABLE} />
}
