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

function sameReminder(printed: string, projected: string): boolean {
  const normalize = (text: string) =>
    text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').replace(/\.$/, '')
  const expected = normalize(projected)
  const actual = normalize(printed)
  if (expected === actual) {
    return true
  }
  // Some editions paraphrase the Forge reminder. Match a shared phrase after the keyword
  // declaration matches, so an unrelated instruction after a keyword stays in the rules.
  const words = expected.match(/[a-z0-9]+/g) ?? []
  const printedWords = actual.match(/[a-z0-9]+/g) ?? []
  if (printedWords.length < 8) {
    return false
  }
  const body = ' ' + printedWords.join(' ') + ' '
  return words.some(
    (_, index) =>
      index + 4 <= words.length &&
      body.includes(' ' + words.slice(index, index + 4).join(' ') + ' '),
  )
}

function withoutCost(description: string, cost?: string | null) {
  if (cost && description.startsWith(cost) && /^[,:]\s/.test(description.slice(cost.length))) {
    return description.slice(cost.length + 1).trimStart()
  }
  return description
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
  const items = [...help]
  const declarations = help.map((item) => {
    const title = item.title.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
    return new RegExp(
      '(?:^|[,—]\\s*)' + title + '(?:\\s*(?:\\{[^{}]+\\}|\\d+(?:/\\d+)?|[—-]))*\\.?$',
      'i',
    )
  })
  const rulesText = normalizeRulesText(text)
    .split('\n')
    .map((line) =>
      line.replace(
        /[ \t]+\(((?:[^()]|\([^()]*\))+)\)/g,
        (match, description: string, offset: number) => {
          const prefix = line.slice(0, offset).trimEnd()
          const keywordIndex = help.findIndex(
            (item, index) =>
              declarations[index]!.test(prefix) &&
              sameReminder(withoutCost(description, item.cost), item.description),
          )
          if (keywordIndex !== -1) {
            const item = items[keywordIndex]!
            items[keywordIndex] = { ...item, description: withoutCost(description, item.cost) }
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
  const primary = new Set(front.items.map(key))
  const otherFaces = card.linkedFaces?.filter((face) => face.name !== card.name) ?? []
  const displaysAllFaces =
    /\bRoom\b/i.test(card.typeLine) || /^(Split|Adventure|Omen)$/i.test(card.faceLayout ?? '')
  const displaysOneOtherFace =
    otherFaces.length === 1 &&
    (/\bBattle\b/i.test(card.typeLine) ||
      /^(Transform|Meld|Modal|Flip|Prepare|Specialize)$/i.test(card.faceLayout ?? ''))
  const faces = (card.linkedFaces ?? []).map((face): CardFaceView => {
    // Older projections can supply the keyword help on the parent.
    const shown = presentFace(face.rulesText, face.mechanicHelp ?? card.mechanicHelp)
    if ((displaysAllFaces || displaysOneOtherFace) && face.name !== card.name) {
      const additional = shown.items.filter(
        (item, index) =>
          !primary.has(key(item)) && (face.mechanicHelp || item !== card.mechanicHelp?.[index]),
      )
      mechanicHelp.push(...additional.map((item) => ({ ...item, faceName: face.name })))
    }
    return { ...face, rulesText: shown.rulesText }
  })
  return { rulesText: front.rulesText, faces, mechanicHelp }
}
