import { PuzzleIdSchema, SavePuzzleDraftInputSchema, type PuzzleCard } from './wire-schemas.ts'

const reserved = new Set(['queue', 'random', 'linked-position'])
const editorialFields = /^(?:mission|cover|theme|order|solution|showbrief):/i
const targetGoals = new Set([
  'play the specified permanent',
  'put the specified permanent on the battlefield',
])
const goals = new Set([
  'win',
  'survive',
  "win before opponent's next turn",
  'destroy specified permanents',
  'destroy specified creatures',
  'remove specified permanents from the battlefield',
  'kill specified creatures',
  'gain control of specified permanents',
  ...targetGoals,
])

export function isAuthoredPuzzleId(id: string): boolean {
  return PuzzleIdSchema.safeParse(id).success && !reserved.has(id)
}

/** The candidate engine validator accepts only engine metadata; play still uses the original text. */
export function engineValidationText(text: string): string {
  return text.replace(
    /(^\[metadata\][ \t]*\r?\n)([\s\S]*?)(?=^\[state\][ \t]*\r?$)/m,
    (_match, heading: string, metadata: string) =>
      heading +
      metadata
        .split('\n')
        .filter((line) => !editorialFields.test(line.trim()))
        .join('\n'),
  )
}

export type AuthoredPuzzle = PuzzleCard & {
  order: number
  turns: number
  objective: string
  solution: string
  showBrief: boolean
}

function positiveInteger(text: string, field: string): number {
  const value = Number(text)
  if (!/^[1-9]\d*$/.test(text) || value > 2_147_483_647) {
    throw new Error(`${field} must be a positive integer`)
  }
  return value
}

/** Check the authored PZL envelope; the Forge browser engine validates and plays the position. */
export function authoredPuzzle(id: string, text: string): AuthoredPuzzle {
  if (!isAuthoredPuzzleId(id)) {
    throw new Error('Invalid or reserved puzzle ID')
  }
  if (!SavePuzzleDraftInputSchema.shape.text.safeParse(text).success) {
    throw new Error('Expected a .pzl fixture of up to 16,384 characters')
  }
  const sections = text.match(/^\[metadata\][ \t]*\r?\n([\s\S]+?)^\[state\][ \t]*\r?\n([\s\S]+)$/m)
  if (!sections) {
    throw new Error('Expected [metadata] and [state] sections')
  }
  const fields = new Map<string, string>()
  for (const line of sections[1]!.split(/\r?\n/).map((line) => line.trim())) {
    if (!line || line.startsWith('#')) {
      continue
    }
    const separator = line.indexOf(':')
    const key = line.slice(0, separator).toLowerCase()
    if (separator <= 0 || fields.has(key)) {
      throw new Error('Invalid or repeated metadata field')
    }
    fields.set(key, line.slice(separator + 1))
  }
  function required(key: string, limit = 500) {
    const value = fields.get(key.toLowerCase())?.trim()
    if (!value || value.length > limit || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) {
      throw new Error(`Expected ${key} (up to ${limit} characters)`)
    }
    return value
  }
  const state = sections[2]!.split(/\r?\n/).map((line) => line.trim())
  const stateFields = state.filter((line) => line && !line.startsWith('#'))
  const stateKeys = new Set(stateFields.map((line) => line.split('=', 1)[0]!.toLowerCase()))
  if (
    stateFields.some((line) => !/^[a-z][a-z0-9]*=/i.test(line)) ||
    stateKeys.size !== stateFields.length ||
    !stateFields.some((line) => /^activeplayer=human$/i.test(line)) ||
    !stateFields.some((line) => /^activephase=main1$/i.test(line))
  ) {
    throw new Error('Expected unique [state] assignments starting with Human in Main1')
  }
  const goal = required('Goal').toLowerCase()
  if (!goals.has(goal)) {
    throw new Error('Expected a supported Forge puzzle Goal')
  }
  if (targetGoals.has(goal)) {
    required('Targets')
  }
  if (fields.has('targetcount')) {
    positiveInteger(fields.get('targetcount')!, 'TargetCount')
  }
  return {
    id,
    name: required('Name', 80),
    mission: required('Mission', 120),
    objective: required('Description'),
    solution: required('Solution'),
    cover: required('Cover', 120),
    theme: required('Theme', 80),
    difficulty: required('Difficulty', 40),
    turns: positiveInteger(fields.get('turns') ?? '', 'Turns'),
    order: positiveInteger(required('Order'), 'Order'),
    showBrief: fields.get('showbrief') === 'yes',
  }
}
