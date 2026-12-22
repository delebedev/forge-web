// The minifier may rewrite the board's motion times (`210ms` as `.21s`) and
// lengths. Read each one from the built stylesheet the way the board does and
// fail the build if a value no longer means what `surface.css` authored.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOARD_DEFAULTS, cssTime } from '../src/features/match/tabletop/animation'

const assets = join(process.argv[2] ?? 'dist', 'assets')
const sheets = readdirSync(assets)
  .filter((name) => name.endsWith('.css'))
  .map((name) => readFileSync(join(assets, name), 'utf8'))
  .filter((css) => /[{;]--place:/.test(css))
assert.equal(sheets.length, 1, `one built stylesheet sets the board timings (${sheets.length})`)
const [css] = sheets as [string]
const seen: string[] = []

function read(name: keyof typeof BOARD_DEFAULTS) {
  const values = new Set(
    Array.from(css.matchAll(new RegExp(`[{;]--${name}:([^;}]+)`, 'g')), (m) => m[1]!.trim()),
  )
  assert.equal(values.size, 1, `the board stylesheet sets --${name} once: ${[...values]}`)
  const value = [...values][0]!
  seen.push(`--${name}:${value}`)
  return value
}
for (const name of ['speed', 'place', 'deal'] as const) {
  const value = read(name)
  assert.equal(cssTime(value, NaN), BOARD_DEFAULTS[name], `--${name}: ${value}`)
}
for (const name of ['gap', 'lift'] as const) {
  const value = read(name)
  assert.match(value, /^[\d.]+px$/, `--${name}: ${value}`)
  assert.equal(parseFloat(value), BOARD_DEFAULTS[name], `--${name}: ${value}`)
}
console.log('Board timings read as authored:', seen.join(' '))
