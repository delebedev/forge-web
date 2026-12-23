import type { CardFaceView, CardView, MechanicHelp } from '@engine/state/gre-view-types'

// Recognize the action and the opening of its printed reminder. The card supplies the
// whole explanation. An unrelated instruction in parentheses belongs to the ability.
const actions = [
  ['Proliferate', /proliferate/i, /^Choose any number of permanents\b/i],
  ['Scry', /scry\s+(?:\d+|X)/i, /^Look at the top\b/i],
  ['Surveil', /surveil\s+(?:\d+|X)/i, /^Look at the top\b/i],
  ['Investigate', /investigates?(?:\s+\d+\s+times)?/i, /^Create (?:a|two|three) Clue\b/i],
  ['Amass', /amass\s+\w+\s+(?:\d+|X)/i, /^Put .+ on an Army\b/i],
  ['Connive', /connives?(?:\s+\d+)?/i, /^Draw .+then discard\b/i],
  ['Explore', /explores?/i, /^Reveal the top card\b/i],
  ['Incubate', /incubate\s+(?:\d+|X)/i, /^Create an Incubator\b/i],
  ['Goad', /goad(?:s|ed)?(?: [\w' ]+)?/i, /^(?:It|They) attack/i],
  ['Discover', /discovers?\s+(?:\d+|X)/i, /^(?:They )?exile cards from the top\b/i],
  ['Populate', /populate/i, /^Create a token that's a copy\b/i],
] as const

export function normalizeRulesText(text: string): string {
  return text.replace(/\\n/g, '\n').replace(/\r\n?/g, '\n').trim()
}

function comparableReminder(text: string, protection: boolean): string {
  const plain = text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').replace(/\.$/, '')
  return protection
    ? plain.replace('equipped/enchanted', 'enchanted').replace(/\bby (?:anything |from )+/g, 'by ')
    : plain
}

function actionHelp(prefix: string, description: string): MechanicHelp | undefined {
  for (const [keyword, action, opensReminder] of actions) {
    const explicit = new RegExp('^To (' + action.source + '),\\s', 'i').exec(description)?.[1]
    const trailing = new RegExp('\\b(' + action.source + ')[.!?]["”]?$', 'i').exec(prefix)?.[1]
    const name =
      explicit && new RegExp('\\b' + action.source + '\\b', 'i').test(prefix)
        ? explicit
        : opensReminder.test(description)
          ? trailing
          : undefined
    if (name) {
      return { keyword, title: name.charAt(0).toUpperCase() + name.slice(1), description }
    }
  }
  return undefined
}

function presentFace(text: string, help: readonly MechanicHelp[] = []) {
  const items = help.map((item) => ({
    ...item,
    title: item.title.replace(/^Protection from from\b/i, 'Protection from'),
  }))
  const rulesText = normalizeRulesText(text)
    .split('\n')
    .map((line) =>
      line.replace(
        /[ \t]+\(((?:[^()]|\([^()]*\))+)\)/g,
        (match, description: string, offset: number) => {
          const prefix = line.slice(0, offset).trimEnd()
          const keywordIndex = items.findIndex((item) => {
            const protection = item.keyword.toLowerCase() === 'protection'
            const title = item.title.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
            return (
              new RegExp(
                '(?:^|[,—]\\s*)' + title + '(?:\\s*(?:\\{[^{}]+\\}|\\d+|[—-]))*\\.?$',
                'i',
              ).test(prefix) &&
              comparableReminder(item.description, protection) ===
                comparableReminder(description, protection)
            )
          })
          if (keywordIndex !== -1) {
            items[keywordIndex] = { ...items[keywordIndex]!, description }
            return ''
          }
          const action = actionHelp(prefix, description)
          if (!action) {
            return match
          }
          items.push(action)
          return ''
        },
      ),
    )
    .join('\n')
  return { rulesText, items }
}

/** The card body and its inspection use the same decision about what belongs in the callout. */
export function cardRulesPresentation(card: CardView) {
  const front = presentFace(card.rulesText ?? '', card.mechanicHelp)
  const mechanicHelp = [...front.items]
  const key = ({ keyword, title, description, cost }: MechanicHelp) =>
    JSON.stringify([keyword, title, description, cost])
  const seen = new Set(front.items.map(key))
  const faces = (card.linkedFaces ?? []).map((face): CardFaceView => {
    // Older projections can supply the keyword help on the parent.
    const shown = presentFace(face.rulesText, face.mechanicHelp ?? card.mechanicHelp)
    const additional = shown.items.filter((item) => !seen.has(key(item)))
    mechanicHelp.push(...additional)
    additional.forEach((item) => seen.add(key(item)))
    return { ...face, rulesText: shown.rulesText }
  })
  return { rulesText: front.rulesText, faces, mechanicHelp }
}
