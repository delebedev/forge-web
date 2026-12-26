import type { SealedSet } from '@shared/api/contracts'

import { draftPackSets } from './course'

// Vite emits content-hashed URLs. The browser only fetches the URL used by the active set.
let urls: Record<string, string> | undefined
function images() {
  return (urls ??= import.meta.glob<string>('./art/*.webp', {
    eager: true,
    query: '?url',
    import: 'default',
  }))
}

function hasSetArt(code: string): boolean {
  return Boolean(images()[`./art/${code}.webp`])
}

export function setArt(code: string): string {
  const art = images()
  return `url("${art[`./art/${code}.webp`] ?? art['./art/fallback.webp']}")`
}

export function defaultDraftSet(
  sets: SealedSet[],
  { unfinished, recent }: { unfinished: string[]; recent: string[] },
  day: number,
  illustrated = hasSetArt,
): string {
  const known = new Set(sets.map(({ code }) => code))
  const saved = [...unfinished, ...recent].find((key) =>
    draftPackSets(key).every((code) => known.has(code)),
  )
  if (saved) {
    return saved
  }
  const featured = sets.filter((set) => set.archetypes?.length && illustrated(set.code))
  if (!featured.length) {
    return sets[0]?.code ?? ''
  }
  return featured[day % featured.length]!.code
}
