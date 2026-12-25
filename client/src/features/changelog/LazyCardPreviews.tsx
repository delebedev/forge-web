import { lazy, Suspense, type ComponentType } from 'react'

const CardPreviews = lazy<ComponentType<{ entries: HTMLElement }>>(() =>
  import('./CardPreviews').then(
    (module) => ({ default: module.CardPreviews }),
    // The entries are readable without previews.
    () => ({ default: () => null }),
  ),
)

/** Previews for the `.changelog-card` names inside `entries`, loaded after the entries show. */
export function LazyCardPreviews({ entries }: { entries: HTMLElement | null }) {
  return <Suspense fallback={null}>{entries && <CardPreviews entries={entries} />}</Suspense>
}
