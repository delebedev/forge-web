import { useState } from 'react'
import type { DraftPackSets } from '@shared/api/course-records'

type Choice = [string, string?, string?]

/** Unchosen packs follow A. A saved mixed draft already chose all three packs. */
export function useBoosterLineup(initial: string | DraftPackSets) {
  const [choice, setChoice] = useState<Choice>()
  const defaults: Choice =
    typeof initial === 'string'
      ? [initial]
      : initial.every((code) => code === initial[0])
        ? [initial[0]]
        : initial
  const [a, b = a, c = a] = choice ?? defaults
  const packSets: DraftPackSets = [a, b, c]

  function chooseSet(code: string, slot?: number) {
    setChoice((previous) => {
      if (slot === undefined) {
        return [code]
      }
      const next: Choice = [...(previous ?? defaults)]
      next[slot] = code
      return next
    })
  }
  return { packSets, chooseSet }
}
