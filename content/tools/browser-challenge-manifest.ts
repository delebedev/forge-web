import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../..')
const challengesDir = resolve(root, 'client/public/challenges')
const output = resolve(root, 'client/src/features/challenges/browser-challenges.generated.json')

function metadata(text: string): Map<string, string> {
  const section = text.match(/\[metadata\]\s*([\s\S]*?)\s*\[state\]/)?.[1]
  assert(section, 'Puzzle is missing [metadata] or [state]')
  return new Map(
    section
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const separator = line.indexOf(':')
        assert(separator > 0, `Invalid metadata line: ${line}`)
        return [line.slice(0, separator), line.slice(separator + 1)]
      }),
  )
}

// Order: the place in the catalog, easy to hard; Next and the daily pick follow it. Forge ignores it.
const challenges = readdirSync(challengesDir)
  .filter((file) => file.endsWith('.pzl'))
  .map((file) => ({ file, fields: metadata(readFileSync(resolve(challengesDir, file), 'utf8')) }))
  .map(({ file, fields }) => {
    const order = Number(fields.get('Order'))
    assert(Number.isInteger(order) && order > 0, `${file} needs positive integer Order`)
    return { file, fields, order }
  })
  .sort((a, b) => a.order - b.order)
  .map(({ file, fields }, index, all) => {
    assert(index === 0 || all[index - 1].order !== all[index].order, `${file} repeats an Order`)
    const turns = Number(fields.get('Turns'))
    assert(Number.isInteger(turns) && turns > 0, `${file} needs positive integer Turns`)
    const name = fields.get('Name')
    const objective = fields.get('Description')
    assert(
      name && fields.get('Goal') && objective,
      `${file} needs Name, Goal, Turns, and Description`,
    )
    // Solution: the line the result shows after a solve, naming the play. Forge ignores the field.
    const mission = fields.get('Mission') ?? objective
    const theme = fields.get('Theme')
    const cover = fields.get('Cover')
    const difficulty = fields.get('Difficulty')
    assert(theme && cover && difficulty, `${file} needs Theme, Cover and Difficulty`)
    const solution = fields.get('Solution')
    return {
      id: basename(file, '.pzl'),
      name,
      objective,
      cover,
      theme,
      mission,
      showBrief: fields.get('ShowBrief') === 'yes',
      difficulty,
      ...(solution && { solution }),
      turns,
    }
  })

assert(challenges.length > 0, 'At least one bundled challenge is required')
const manifest = `${JSON.stringify(challenges, null, 2)}\n`
if (process.argv.includes('--check')) {
  assert.equal(readFileSync(output, 'utf8'), manifest, 'Run bun run challenge:manifest')
} else {
  writeFileSync(output, manifest)
}
