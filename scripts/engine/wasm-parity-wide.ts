// The wide Wasm parity run: writes a seeded wide matrix (wasm-parity-matrix.ts), runs the parity gate on it with
// a second JVM recording as control, and sorts every game into a verdict:
//   pass         the module played it byte for byte as the JVM did
//   module       the JVM played it the same twice, and the module did not: a module fault to look at
//   jvm-flaky    the two JVM recordings already differ, so the module's result proves nothing
// node scripts/engine/wasm-parity-wide.ts [--seed 1] [--ai-vs-ai 20] [--constructed 20] [--puzzles 40]
// Run through `bun run engine:wasm-parity-wide`. The report goes to browser-engine/build/wasm-parity/wide.md.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '1' },
    'ai-vs-ai': { type: 'string', default: '20' },
    constructed: { type: 'string', default: '20' },
    puzzles: { type: 'string', default: '40' },
    // Re-sorts the last run's verdict files without playing anything.
    'report-only': { type: 'boolean', default: false },
  },
})

const root = 'browser-engine/build/wasm-parity'
const matrix = path.resolve('browser-engine/build/wasm-parity-wide-games.tsv')
const run = (command: string, args: string[]) =>
  spawnSync(command, args, { stdio: 'inherit' }).status ?? 1

if (
  !values['report-only'] &&
  run('node', [
    'scripts/engine/wasm-parity-matrix.ts',
    '--out',
    matrix,
    '--seed',
    values.seed!,
    '--ai-vs-ai',
    values['ai-vs-ai']!,
    '--constructed',
    values.constructed!,
    '--puzzles',
    values.puzzles!,
  ]) !== 0
) {
  process.exit(1)
}
// The catalog both sides read, as CI's parity job builds it.
if (
  !values['report-only'] &&
  !existsSync('public/browser-engine/catalog/manifest.json') &&
  run('python3', ['scripts/build/build-browser-catalog.py']) !== 0
) {
  process.exit(1)
}
// Both compares exit non-zero when a game differs; --continue runs the control anyway, and the verdict
// files, not Gradle's exit status, decide the outcome.
if (!values['report-only']) {
  // A step that fails before its compare must not leave the last run's verdicts to be read as this run's.
  for (const file of ['verdicts.tsv', 'control-verdicts.tsv', 'wide.md']) {
    rmSync(path.join(root, file), { force: true })
  }
  run('./leyline/gradlew', [
    '-p',
    'browser-engine',
    'catalogIndex',
    'wasmParity',
    'wasmParityControl',
    '--continue',
    '-PruntimeJavaVersion=17',
    '-PbrowserPrune=true',
    `-PwasmParityGames=${matrix}`,
    '-PwasmParityKeepGoing=true',
  ])
}

const read = (file: string) => {
  const full = path.join(root, file)
  if (!existsSync(full)) {
    console.error(`wide: ${full} is missing; the gate did not get as far as comparing`)
    process.exit(1)
  }
  return new Map(
    readFileSync(full, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t') as [string, string]),
  )
}
const wasm = read('verdicts.tsv')
const control = read('control-verdicts.tsv')
const wide = (name: string) => name.startsWith('wide-')
// The canary, monitor and limited reports: one verdict line each, judged like a game.
const CHECKS = new Set(['canary', 'monitor', 'limited'])
const check = (name: string) => CHECKS.has(name)
const start = (name: string) => !wide(name) && !check(name)

type Verdict = 'pass' | 'module' | 'jvm-flaky'
const rows: { name: string; verdict: Verdict; wasm: string; control: string }[] = []
for (const [name, result] of wasm) {
  const jvm = control.get(name) ?? 'missing'
  const verdict: Verdict =
    result === 'identical' ? 'pass' : jvm === 'identical' ? 'module' : 'jvm-flaky'
  rows.push({ name, verdict, wasm: result, control: jvm })
}
const skippedFile = path.join(root, 'jvm/skipped.tsv')
const skipped = existsSync(skippedFile)
  ? readFileSync(skippedFile, 'utf8').split('\n').filter(Boolean)
  : []

const count = (verdict: Verdict, filter: (name: string) => boolean = () => true) =>
  rows.filter((row) => row.verdict === verdict && filter(row.name)).length
const lines = [
  `# Wide Wasm parity run, seed ${values.seed}`,
  '',
  `${rows.filter((row) => wide(row.name)).length} wide games, ${rows.filter((row) => start(row.name)).length} puzzle starts and ${rows.filter((row) => check(row.name)).length} reports compared.`,
  '',
  '| | wide games | puzzle starts | reports |',
  '|---|---|---|---|',
  ...(['pass', 'module', 'jvm-flaky'] as const).map(
    (verdict) =>
      `| ${verdict} | ${count(verdict, wide)} | ${count(verdict, start)} | ${count(verdict, check)} |`,
  ),
  `| skipped (the JVM could not play it) | ${skipped.length} | | |`,
  '',
  '## Module faults',
  '',
  'The JVM played these the same twice and the module did not. The gate log names the first differing frame.',
  '',
  ...rows.filter((row) => row.verdict === 'module').map((row) => `- ${row.name}: ${row.wasm}`),
  '',
  '## JVM nondeterminism',
  '',
  ...rows
    .filter((row) => row.verdict === 'jvm-flaky')
    .map((row) => `- ${row.name}: wasm ${row.wasm}, jvm control ${row.control}`),
  '',
  '## Skipped',
  '',
  ...skipped.map((line) => `- ${line.replace('\t', ': ')}`),
  '',
]
writeFileSync(path.join(root, 'wide.md'), lines.join('\n'))
console.log(lines.slice(0, 11).join('\n'))
console.log(`wide: report in ${path.join(root, 'wide.md')}`)
process.exit(count('module') > 0 ? 1 : 0)
