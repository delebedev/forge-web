// Writes a wide matrix for the Wasm parity gate: seeded games drawn from every deck and puzzle, so the module
// takes code paths the fixed matrix (browser-engine/wasm-parity/games.tsv) never reaches. The same --seed always
// writes the same matrix, so a failing game can be replayed alone from its row.
// node scripts/engine/wasm-parity-matrix.ts --out <file> [--seed 1] [--ai-vs-ai 20] [--constructed 20]
//   [--puzzles 40] [--decks leyline/data/decks]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    seed: { type: 'string', default: '1' },
    'ai-vs-ai': { type: 'string', default: '20' },
    constructed: { type: 'string', default: '20' },
    puzzles: { type: 'string', default: '40' },
    decks: { type: 'string', default: 'leyline/data/decks' },
  },
})
if (!values.out) {
  throw new Error('--out <file> is required')
}
const seed = Number(values.seed)
// Game seeds are seed * 10000 + index and the engine reads them as a Java int.
const MAX_SEED = Math.floor((2 ** 31 - 1 - 9_999) / 10_000)
if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
  throw new Error(`--seed must be a whole number from 0 to ${MAX_SEED}`)
}
const count = (name: 'ai-vs-ai' | 'constructed' | 'puzzles') => {
  const value = Number(values[name])
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`--${name} must be a whole number`)
  }
  return value
}

// mulberry32: small, seedable, and the same in every JavaScript runtime.
let state = seed >>> 0
const random = () => {
  state = (state + 0x6d2b79f5) >>> 0
  let t = state
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)]!
const shuffled = <T>(items: T[]): T[] => {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}
const slug = (file: string) =>
  path
    .basename(file, path.extname(file))
    .toLowerCase()
    .replace(/^\d\d-\d\d-\d\d-/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 24)
    // A puzzle id must not start or end with '-' (BrowserRuntime), and the cut above can leave one.
    .replace(/^-+|-+$/g, '')

const decksDir = values.decks!
// Commander decks are left out: the parity games start constructed matches, which reject a Commander section.
const decks = readdirSync(decksDir)
  .filter((file) => file.endsWith('.txt'))
  .filter((file) => !/^commander\s*$/im.test(readFileSync(path.join(decksDir, file), 'utf8')))
  .sort()
// Puzzle rows name their file relative to the decks directory, as the fixed matrix does. Puzzles the JVM plays
// differently from run to run are left out; this list must match UNORDERED_PUZZLES in WasmParity.kt.
const UNORDERED_PUZZLES = new Set(['room-surgical-suite.pzl'])
const puzzleDirs = ['e2e/fixtures', 'public/challenges', 'leyline/data/puzzles']
const puzzles = puzzleDirs.flatMap((dir) =>
  readdirSync(dir)
    .filter((file) => file.endsWith('.pzl') && !UNORDERED_PUZZLES.has(file))
    .sort()
    .map((file) => path.relative(decksDir, path.join(dir, file))),
)

const rows: string[] = []
const gameSeed = (index: number) => seed * 10_000 + index
let index = 0
// Every deck plays at least once before any plays twice: walk shuffled decks, refilling when they run out.
let pool: string[] = []
const nextDeck = () => {
  if (pool.length === 0) {
    pool = shuffled(decks)
  }
  return pool.pop()!
}
for (const type of ['ai-vs-ai', 'constructed'] as const) {
  for (let i = 0; i < count(type); i++) {
    const deck1 = nextDeck()
    let deck2 = nextDeck()
    if (deck2 === deck1) {
      deck2 = pick(decks.filter((deck) => deck !== deck1))
    }
    const name = `wide-${type === 'ai-vs-ai' ? 'ai' : 'human'}-${index}-${slug(deck1)}-vs-${slug(deck2)}`
    rows.push([name, gameSeed(index), deck1, deck2, type].join('\t'))
    index++
  }
}
for (const puzzle of shuffled(puzzles).slice(0, count('puzzles'))) {
  rows.push(
    [`wide-puzzle-${index}-${slug(puzzle)}`, gameSeed(index), puzzle, '-', 'puzzle'].join('\t'),
  )
  index++
}

mkdirSync(path.dirname(values.out), { recursive: true })
writeFileSync(
  values.out,
  [
    `# Wide Wasm parity matrix, seed ${seed}: written by scripts/engine/wasm-parity-matrix.ts; do not edit.`,
    ...rows,
    '',
  ].join('\n'),
)
console.log(`matrix: ${rows.length} games, seed ${seed} -> ${values.out}`)
