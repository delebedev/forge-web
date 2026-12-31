import type { CardFaceView, CardView, MechanicHelp } from '@engine/state/gre-view-types'

export function normalizeRulesText(text: string): string {
  return text.replace(/\\n/g, '\n').replace(/\r\n?/g, '\n').trim()
}

/**
 * Lifts each printed reminder that has an explanation off the card. The engine decides what an
 * explanation says (browser-engine cards/help); here the card's own words decide what may leave it.
 */
function presentFace(text: string, help: readonly MechanicHelp[] = []) {
  const original = normalizeRulesText(text)
  const items = new Map<string, MechanicHelp>()
  const removals = new Map<number, string>()
  for (const item of help) {
    // A grant carries the engine's ability text, which can still hold an unfilled template.
    if (
      !item.description.trim() ||
      /%[a-z0-9]|\{\d+\s*,|<[/a-z]/i.test(item.title + item.description)
    ) {
      continue
    }
    const offset = item.reminderAt
    if (offset != null) {
      const span = ` (${item.description})`
      const end = offset + span.length
      if (
        !original.startsWith(span, offset) ||
        (end !== original.length && original[end] !== '\n')
      ) {
        continue
      }
      removals.set(offset, span)
    }
    // The card's own explanation stands for the same mechanic gained during the game.
    const identity = `${item.title} ${item.cost ?? ''}`.toLowerCase()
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
  const front = presentFace(rulesText, frontHelp)
  const faces = (visible ? (card.linkedFaces ?? []) : []).map((face): CardFaceView => {
    const shown = presentFace(face.rulesText, useHelp ? face.mechanicHelp : undefined)
    return { ...face, rulesText: shown.rulesText, mechanicHelp: shown.items }
  })
  return { rulesText: front.rulesText, faces, mechanicHelp: front.items }
}
