import { PuzzleContentSchema, PuzzleIdSchema, type PuzzleContent } from './wire-schemas.ts'

const reserved = new Set(['queue', 'random', 'linked-position'])
const editorialFields = new Set(['mission', 'cover', 'theme', 'order', 'solution', 'showbrief'])
const engineFields = new Set(['name', 'goal', 'turns', 'difficulty', 'description'])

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
        .filter(
          (line) =>
            !line.includes(':') ||
            !editorialFields.has(line.trim().split(':', 1)[0]!.toLowerCase()),
        )
        .join('\n'),
  )
}

export type AuthoredPuzzle = PuzzleContent & { id: string }

/** Check the authored PZL envelope; the Forge browser engine validates and plays the position. */
export function authoredPuzzle(id: string, text: string): AuthoredPuzzle {
  if (!isAuthoredPuzzleId(id)) {
    throw new Error('Invalid or reserved puzzle ID')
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
    if (
      separator <= 0 ||
      fields.has(key) ||
      (!engineFields.has(key) && !editorialFields.has(key))
    ) {
      throw new Error('Invalid or repeated metadata field')
    }
    fields.set(key, line.slice(separator + 1).trim())
  }
  const showBrief = fields.get('showbrief')?.toLowerCase()
  if (showBrief !== undefined && showBrief !== 'yes' && showBrief !== 'no') {
    throw new Error('ShowBrief must be yes or no')
  }
  fields.delete('showbrief')
  const puzzle = PuzzleContentSchema.safeParse({
    ...Object.fromEntries(fields),
    turns: Number(fields.get('turns')),
    order: Number(fields.get('order')),
    showBrief: showBrief === 'yes',
    position: `[state]\n${sections[2]}`,
  })
  if (!puzzle.success) {
    const issue = puzzle.error.issues[0]!
    throw new Error(`${issue.path.join('.')}: ${issue.message}`)
  }
  return { id, ...puzzle.data }
}

/** Serialize the JSON position once for the engine and the browser's saved game. */
export function puzzleText({ position, showBrief, ...puzzle }: PuzzleContent): string {
  const keys = [
    'name',
    'goal',
    'turns',
    'difficulty',
    'description',
    'mission',
    'cover',
    'theme',
    'order',
    'solution',
  ] as const
  return [
    '[metadata]',
    ...keys.map((key) => `${key}:${puzzle[key]}`),
    `ShowBrief:${showBrief ? 'yes' : 'no'}`,
    position,
  ].join('\n')
}
