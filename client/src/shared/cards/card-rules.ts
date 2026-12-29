import type { CardFaceView, CardView, MechanicHelp } from '@engine/state/gre-view-types'
import { hasFixedMeaning, hasReadingDeclaration, readingDeclaration } from './reading-help-contract'

export function normalizeRulesText(text: string): string {
  return text.replace(/\\n/g, '\n').replace(/\r\n?/g, '\n').trim()
}

function presentFace(text: string, typeLine: string, help: readonly MechanicHelp[] = []) {
  const original = normalizeRulesText(text)
  const items = new Map<string, MechanicHelp>()
  const removals = new Map<number, string>()
  for (const item of help) {
    if (
      (item.version !== 1 && !item.granted) ||
      !item.keyword.trim() ||
      !item.title.trim() ||
      !item.description.trim() ||
      /%[a-z0-9]|\{\d+\s*,|<[/a-z]/i.test(item.title + item.description)
    ) {
      continue
    }
    const offset = item.reminderAt
    const declaration = item.granted ? undefined : readingDeclaration(item, typeLine)
    if (!item.granted && !declaration) {
      continue
    }
    if (offset != null) {
      const span = ` (${item.description})`
      const end = offset + span.length
      if (
        item.granted ||
        !Number.isSafeInteger(offset) ||
        offset <= 0 ||
        /[()\n]/.test(item.description) ||
        !original.startsWith(span, offset) ||
        (end !== original.length && original[end] !== '\n') ||
        !declaration ||
        !hasReadingDeclaration(
          item,
          declaration,
          original.slice(original.lastIndexOf('\n', offset - 1) + 1, offset),
        )
      ) {
        continue
      }
      removals.set(offset, span)
    } else if (
      declaration &&
      !original.split('\n').some((line) => hasReadingDeclaration(item, declaration, line))
    ) {
      continue
    }
    // A creature's printed Ward and the same granted Ward can name different subjects.
    const ward =
      item.title === 'Ward' &&
      (item.keyword === 'Ward' || (item.granted && item.keyword === `Ward ${item.cost}`)) &&
      readingDeclaration({ ...item, keyword: 'Ward' }, typeLine)
    const identity =
      ward ||
      (hasFixedMeaning(item) && item.title.toLowerCase()) ||
      JSON.stringify([item.keyword, item.title, item.cost ?? null, item.description])
    if (!items.has(identity) || (items.get(identity)?.granted && !item.granted)) {
      items.set(identity, item)
    }
  }
  let rulesText = original
  for (const [offset, span] of [...removals].sort(([a], [b]) => b - a)) {
    rulesText = rulesText.slice(0, offset) + rulesText.slice(offset + span.length)
  }
  return { rulesText, items: [...items.values()] }
}

/** The full wording is the default. Only reading previews can move a reminder to the panel. */
export function cardRulesPresentation(card: CardView, panel = false) {
  const visible = !card.faceDown && !card.detailsPending
  const rulesText = visible ? (card.rulesText ?? '') : ''
  const useHelp = panel && visible && card.abilityLoss === undefined && !card.copy
  const frontHelp =
    panel && visible
      ? card.mechanicHelp?.filter((item) => (useHelp && !card.rulesUnavailable) || item.granted)
      : undefined
  const front = presentFace(rulesText, card.typeLine, frontHelp)
  const faces = (visible ? (card.linkedFaces ?? []) : []).map((face): CardFaceView => {
    const shown = presentFace(
      face.rulesText,
      face.typeLine,
      useHelp ? face.mechanicHelp : undefined,
    )
    return { ...face, rulesText: shown.rulesText, mechanicHelp: shown.items }
  })
  return { rulesText: front.rulesText, faces, mechanicHelp: front.items }
}
