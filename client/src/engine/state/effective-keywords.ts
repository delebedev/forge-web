import type { GameObject } from './gre-tables'
import type { CardMeta, CardView } from './gre-view-types'

/** Explicit grant identities, shared by every card that receives the keyword. */
export const GRANTED_KEYWORDS: ReadonlyMap<number, string> = new Map([
  [2, 'Hexproof'],
  [4, 'Double strike'],
  [5, 'Deathtouch'],
  [6, 'First strike'],
  [7, 'Haste'],
  [8, 'Flying'],
  [11, 'Indestructible'],
  [12, 'Lifelink'],
  [13, 'Reach'],
  [14, 'Trample'],
  [15, 'Vigilance'],
  [142, 'Menace'],
])

const GRANTED_NAMES = new Set([...GRANTED_KEYWORDS.values()].map((name) => name.toLowerCase()))

/**
 * Keywords, lowercased, that the object's current ability rows no longer carry. The engine omits
 * rows an ability-removing effect hides, so the rows are the effective ability list. Undefined is
 * unknown. A printed keyword is known through a declared ability row or an AddAbility grant of the
 * same keyword in [annotationGrants]; a granted keyword is known through its explicit grant identity
 * or such an AddAbility grant. Absence is never inferred from printed text alone.
 */
export function lostKeywords(
  object: GameObject | undefined,
  meta: CardMeta | undefined,
  keywordNames: ReadonlyMap<number, string>,
  annotationGrants: Iterable<string> = [],
): ReadonlySet<string> | undefined {
  if (!object || object.isFacedown || !meta?.keywords) {
    return undefined
  }
  const declared = new Set(
    Object.values(meta.abilities ?? {}).flatMap((ability) =>
      ability.keyword ? [ability.keyword.toLowerCase()] : [],
    ),
  )
  const present = new Set(
    (object.uniqueAbilities ?? []).flatMap((ability) => {
      const name = keywordNames.get(ability.grpId ?? 0)
      return name ? [name.toLowerCase()] : []
    }),
  )
  const printed = new Set(meta.keywords.map((name) => name.toLowerCase()))
  const annotated = new Set([...annotationGrants].map((name) => name.toLowerCase()))
  const granted = new Set([...GRANTED_NAMES, ...annotated])
  const known = (name: string) =>
    printed.has(name) ? declared.has(name) || annotated.has(name) : granted.has(name)
  return new Set(
    [...printed, ...declared, ...granted].filter((name) => known(name) && !present.has(name)),
  )
}

export function reconcileEffectiveKeywords(
  card: CardView,
  lost: ReadonlySet<string> | undefined,
): CardView {
  if (!lost?.size) {
    return card
  }
  const kept = (keyword: string) => !lost.has(keyword.toLowerCase())
  return {
    ...card,
    keywords: card.keywords?.filter(kept),
    grantedKeywords: card.grantedKeywords?.filter(kept),
    mechanicHelp: card.mechanicHelp?.filter((help) => kept(help.keyword)),
  }
}
