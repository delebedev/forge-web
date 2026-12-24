import { lazy, Suspense, useLayoutEffect, useState, type ComponentType } from 'react'
import { ChangelogPage } from './ChangelogPage'
import { CHANGELOG_UNAVAILABLE } from './entries'

const CardPreviews = lazy<ComponentType<{ entries: HTMLElement }>>(() =>
  import('./CardPreviews').then(
    (module) => ({ default: module.CardPreviews }),
    // The entries are readable without previews.
    () => ({ default: () => null }),
  ),
)

// Read before React replaces the initial HTML. Links to /changelog load the page in full, so
// every document that shows this route arrived with its entries.
const servedEntries =
  typeof document === 'undefined' ? null : document.querySelector('.changelog-entries')?.innerHTML

export function ChangelogRoute() {
  const [entries, setEntries] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    // The day or month the address names. The browser scrolls to later links itself.
    document.getElementById(location.hash.slice(1))?.scrollIntoView()
    setEntries(document.querySelector<HTMLElement>('.changelog-entries'))
  }, [])
  return (
    <>
      <ChangelogPage entries={servedEntries ?? CHANGELOG_UNAVAILABLE} />
      <Suspense fallback={null}>{entries && <CardPreviews entries={entries} />}</Suspense>
    </>
  )
}
