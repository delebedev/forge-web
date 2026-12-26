// The Wasm half of the parity gate: replays the client messages the JVM recorder sent, game by game in the
// recorder's order, through the module's exports, and writes the frames for `WasmParity compare`.
// Run through `bun run engine:wasm-parity`, which records, replays and compares.
// node browser-engine/tools/wasm-parity.ts --jvm <dir> --out <dir> [--module dir] [--catalog dir] [--decks dir]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { type GameInput, NodeEngine, playGame } from './wasm-engine-node.ts'

const { values } = parseArgs({
  options: {
    jvm: { type: 'string' },
    out: { type: 'string' },
    module: { type: 'string', default: 'browser-engine/build/wasm' },
    catalog: { type: 'string', default: 'client/public/browser-engine/catalog' },
    decks: { type: 'string', default: 'leyline/data/decks' },
  },
})
const jvm = values.jvm!
const out = values.out!
mkdirSync(out, { recursive: true })

// Must match WasmParity.kt's AI_LIMIT_SECONDS, LOW_AI_LIMIT_SECONDS, LOW_AI_LIMIT_CLOCK and FRAMES_AFTER_AI_TIMEOUT.
const AI_LIMIT_SECONDS = 600
const LOW_AI_LIMIT_SECONDS = 1
const LOW_AI_LIMIT_CLOCK = 100
const FRAMES_AFTER_AI_TIMEOUT = 20
// A late-ai row holds its first AI decision this long: past Leyline's 15 s priority wait (WasmParity.kt, LATE_AI).
const LATE_AI_MS = 16_000
// The host fails a match after 60 s without a heartbeat answer (HEARTBEAT_TIMEOUT_MS in browser-engine.ts) and
// sends one every 10 s; the gate holds the module to one heartbeat interval, a margin under that timeout.
const MAX_BUSY_MS = 10_000

const node = await NodeEngine.load(values.module!, values.catalog!)
console.log(
  `wasm: module ${node.timings.loadMs.toFixed(0)} ms, catalog ${node.timings.initializeMs.toFixed(0)} ms`,
)

const games = readFileSync(path.join(jvm, 'games.tsv'), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => {
    // An optional sixth column holds a row to a tighter event-loop limit, in ms.
    const [name, seed, deck1, deck2, gameType, maxBusyMs] = line.split('\t')
    return {
      name,
      seed: Number(seed),
      deck1,
      deck2,
      gameType,
      maxBusyMs: maxBusyMs ? Number(maxBusyMs) : MAX_BUSY_MS,
    }
  })
  .map((game) => {
    if (!(game.maxBusyMs > 0)) {
      throw new Error(`${game.name}: the event-loop limit must be a positive number of ms`)
    }
    return game
  })

// The module writes Leyline's slf4j warnings to standard output (console.log) and its slf4j errors to standard
// error (console.error), as the page sees them; Forge's tinylog writes both to console.log. Every game runs in this one module, as a player's games run in one
// worker, so a report logged while a game runs fails that game: a game loop that outlives its game's shutdown
// (a warning), and a warning that reached console.error, where the page would count it as an error.
const survivors: string[] = []
const report =
  (write: (...args: unknown[]) => void, error: boolean) =>
  (...args: unknown[]) => {
    const line = args.map(String).join(' ')
    if (line.includes('still running after shutdown')) {
      survivors.push(line)
    }
    if (error && line.startsWith('WARN ')) {
      survivors.push(`a warning reached console.error: ${line}`)
    }
    write(...args)
  }
console.log = report(console.log.bind(console), false)
console.error = report(console.error.bind(console), true)

const jvmFrames = (name: string) =>
  readFileSync(path.join(jvm, `${name}.frames`), 'utf8')
    .split('\n')
    .filter(Boolean).length

let totalMs = 0
let longestBusy = { ms: 0, game: '' }
let attributed = 0
for (const game of games) {
  const inputs: GameInput[] = readFileSync(path.join(jvm, `${game.name}.inputs`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [afterFrames, payload, seat] = line.split('\t')
      return { afterFrames: Number(afterFrames), payload, seat: seat ? Number(seat) : 1 }
    })
  let outcome: string
  let frames: string[] = []
  try {
    // A puzzle row names its .pzl file (relative to the decks directory) in the first deck column. A
    // puzzle-start row plays only as far as the JVM recorded: up to the first prompt for seat 1.
    const startOnly = game.gameType === 'puzzle-start'
    // An ai-limit row is an AI-vs-AI game at a one-second limit, played on its own: it must report an
    // ai-timeout and play on.
    const aiLimit = game.gameType === 'ai-limit'
    const watched = game.gameType === 'ai-vs-ai' || aiLimit
    const friends = game.gameType === 'human-vs-human'
    const lateAi = game.gameType === 'late-ai'
    const puzzle = game.gameType === 'puzzle' || lateAi || startOnly
    if (lateAi) {
      node.engine.stallNextAiCheck(LATE_AI_MS)
    }
    node.engine.scaleAiClock(aiLimit ? LOW_AI_LIMIT_CLOCK : 1)
    const run = await playGame(node, {
      deck1: puzzle ? '' : readFileSync(path.join(values.decks!, game.deck1), 'utf8'),
      deck2: puzzle ? '' : readFileSync(path.join(values.decks!, game.deck2), 'utf8'),
      puzzleId: puzzle ? game.name : '',
      puzzleText: puzzle ? readFileSync(path.join(values.decks!, game.deck1), 'utf8') : '',
      seed: game.seed,
      matchId: `parity-${game.name}`,
      gameType:
        startOnly || lateAi
          ? 'puzzle'
          : watched || friends
            ? 'constructed'
            : (game.gameType as 'constructed' | 'puzzle'),
      people: watched ? [] : friends ? [1, 2] : [1],
      ...(startOnly ? { untilFrames: jvmFrames(game.name) } : {}),
      ...(aiLimit ? { framesAfterAiTimeout: FRAMES_AFTER_AI_TIMEOUT } : {}),
      inputs,
      aiTimeoutSeconds: aiLimit ? LOW_AI_LIMIT_SECONDS : AI_LIMIT_SECONDS,
      stallMs: startOnly ? 30_000 : lateAi ? LATE_AI_MS + 30_000 : 600_000,
    })
    if (lateAi) {
      node.engine.stallNextAiCheck(0)
    }
    frames = run.frames
    if (friends) {
      writeFileSync(path.join(out, `${game.name}.guest.frames`), run.guestFrames.join('\n'))
    }
    totalMs += run.ms
    if (aiLimit) {
      writeFileSync(
        path.join(out, `${game.name}.timeouts`),
        run.aiTimeouts.map((t) => `${t}\n`).join(''),
      )
    }
    const problems = [
      ...run.errors,
      ...(aiLimit
        ? run.aiTimeouts.some((timeout) => JSON.parse(timeout).seconds === LOW_AI_LIMIT_SECONDS)
          ? []
          : [`no ai-timeout at a ${LOW_AI_LIMIT_SECONDS} s limit`, ...run.aiTimeouts]
        : run.aiTimeouts.map((timeout) => `ai-timeout ${timeout}`)),
      ...(run.completed ? [] : ['no MatchCompleted frame']),
      ...(run.longestBusyMs > game.maxBusyMs
        ? [
            `held the event loop ${run.longestBusyMs.toFixed(0)} ms without yielding (limit ${game.maxBusyMs} ms)`,
          ]
        : []),
    ]
    outcome = problems.length === 0 ? 'completed' : problems.join('\n')
    if (run.longestBusyMs > longestBusy.ms) {
      longestBusy = { ms: run.longestBusyMs, game: game.name }
    }
    console.log(
      `wasm ${game.name}: ${run.frames.length} frames, ${run.ms.toFixed(0)} ms, longest without yielding ${run.longestBusyMs.toFixed(0)} ms`,
    )
    for (const stretch of run.longStretches) {
      console.log(
        `wasm ${game.name}: ${stretch.ms.toFixed(0)} ms without yielding, after frame ${stretch.fromFrame}, frames ${stretch.fromFrame + 1}-${stretch.toFrame} during it`,
      )
    }
  } catch (error) {
    outcome = `failed: ${error instanceof Error ? error.message : String(error)}`
    console.log(`wasm ${game.name}: ${outcome}`)
  }
  // Reports logged while this game ran are its own, whether its replay finished or threw.
  const mine = survivors.slice(attributed)
  attributed = survivors.length
  if (mine.length > 0) {
    outcome = [...(outcome === 'completed' ? [] : [outcome]), ...mine].join('\n')
  }
  writeFileSync(path.join(out, `${game.name}.frames`), frames.join('\n'))
  writeFileSync(path.join(out, `${game.name}.outcome`), `${outcome}\n`)
}
// Must match WasmParity.kt: each puzzle's validation, one sealed pool and one whole draft, picking each pack's
// first card.
const limitedStarted = performance.now()
const limited: string[] = []
const catalogVersion = node.catalogVersion
for (const game of games.filter((game) => game.gameType === 'puzzle')) {
  limited.push(
    await node.engine.validatePuzzle(readFileSync(path.join(values.decks!, game.deck1), 'utf8')),
  )
}
limited.push(await node.engine.sealed(JSON.stringify({ set: 'FDN', seed: 7, catalogVersion })))
const picks: string[] = []
const draftRequest = () => JSON.stringify({ set: 'FDN', seed: 11, picks, catalogVersion })
for (;;) {
  const answer = await node.engine.draft(draftRequest())
  limited.push(answer)
  const state = answer ? (JSON.parse(answer) as { pack?: string[]; complete?: boolean }) : {}
  if (!state.pack) {
    console.log(`wasm limited: draft failed: ${answer || node.engine.failureDiagnostic()}`)
    break
  }
  if (state.complete) {
    limited.push(await node.engine.draftComplete(draftRequest()))
    break
  }
  picks.push(state.pack[0]!)
}
writeFileSync(path.join(out, 'limited.txt'), limited.map((line) => `${line}\n`).join(''))
console.log(`wasm limited: ${(performance.now() - limitedStarted).toFixed(0)} ms`)

// After the games: the canary loads every card to fold their names.
writeFileSync(path.join(out, 'canary.txt'), node.engine.semanticsCanary())
writeFileSync(path.join(out, 'monitor.txt'), await node.engine.monitorCanary())
console.log(`wasm: ${games.length} games in ${(totalMs / 1000).toFixed(1)} s of play`)
console.log(
  `wasm: longest stretch without yielding ${longestBusy.ms.toFixed(0)} ms, in ${longestBusy.game}`,
)
process.exit(0)
