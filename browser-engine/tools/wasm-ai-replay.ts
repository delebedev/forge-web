// The AI replay check: a match rebuilt by replaying its inputs must reach the same game on a faster or slower
// device. The AI's time limit is the one input the seed and the player's messages do not carry, so the engine
// reports where it cut the AI off (`ai-cut`) and a replay passes those cuts back.
//
// One AI-vs-AI game is played to turn TURNS on the AI's real clock and again on a clock SLOW_SCALE times as fast
// (a device that much slower), each live and as a replay of the other. Every AI time read goes through that one
// clock, so a read the cuts do not cover changes a replay. Each replay must send the frames its recording sent
// through turn TURNS: a random stream that moved elsewhere shows in the shuffles, draws and AI picks that follow.
// (Where the stream stands at a frame is no check here: with no player to wait for, the game runs on while its
// frames go out.) The slow live run must differ from the fast one, or the slowdown proved nothing. `--without-cuts`
// replays without passing the cuts back, as a host did before them: it must fail.
// node browser-engine/tools/wasm-ai-replay.ts [--module dir] [--catalog dir] [--decks dir] [--without-cuts]
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { type GameRun, NodeEngine, framesDigest, playGame } from './wasm-engine-node.ts'

const { values } = parseArgs({
  options: {
    module: { type: 'string', default: 'browser-engine/build/wasm' },
    catalog: { type: 'string', default: 'client/public/browser-engine/catalog' },
    decks: { type: 'string', default: 'leyline/data/decks' },
    'without-cuts': { type: 'boolean', default: false },
    turns: { type: 'string', default: '20' },
  },
})

const TURNS = Number(values.turns)
// The browser's AI limit; the cuts, not the limit, decide a replay.
const AI_LIMIT_SECONDS = 15
// The slow device: the AI's clock runs this many times as fast as real time.
const SLOW_SCALE = 200
const GAME = {
  seed: 1002,
  deck1: '26-01-10-naya-control-yunk3r-798417.txt',
  deck2: 'Black aggro.txt',
}

const node = await NodeEngine.load(values.module!, values.catalog!)
const deck = (file: string) => readFileSync(path.join(values.decks!, file), 'utf8')

async function play(slow: boolean, aiCuts?: number[]): Promise<GameRun> {
  node.engine.scaleAiClock(slow ? SLOW_SCALE : 1)
  try {
    const run = await playGame(node, {
      deck1: deck(GAME.deck1),
      deck2: deck(GAME.deck2),
      seed: GAME.seed,
      // Frames carry the match id, so every run is the same match.
      matchId: 'ai-replay',
      gameType: 'ai-vs-ai',
      aiTimeoutSeconds: AI_LIMIT_SECONDS,
      untilTurn: TURNS,
      stallMs: 600_000,
      ...(aiCuts && !values['without-cuts'] ? { aiCuts } : {}),
    })
    if (run.errors.length > 0 || !run.completed) {
      throw new Error(run.errors.join('\n') || 'the game ended without a frame')
    }
    const label = `${slow ? 'slow' : 'fast'} ${aiCuts ? `replay of ${aiCuts.length} cuts` : 'live'}`
    console.log(
      `ai-replay ${label}: turn ${run.turn}, ${run.frames.length} frames, ${run.aiCuts.length} cuts, ${(run.ms / 1000).toFixed(1)} s`,
    )
    return run
  } finally {
    node.engine.scaleAiClock(1)
  }
}

/** The first frame two runs differ at, or -1. */
function firstDifference(a: string[], b: string[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return i
    }
  }
  return -1
}

const problems: string[] = []
const fast = await play(false)
const slow = await play(true)
if (framesDigest(fast.frames) === framesDigest(slow.frames)) {
  problems.push(
    'setup: the slowed AI played the same game as the full-speed one, so it tests nothing',
  )
}
for (const [name, recorded, replay] of [
  ['the full-speed game replayed on the slowed AI', fast, await play(true, fast.aiCuts)],
  ['the slowed game replayed at full speed', slow, await play(false, slow.aiCuts)],
] as const) {
  const at = firstDifference(recorded.frames, replay.frames)
  if (at >= 0) {
    problems.push(
      `${name} differs from frame ${at} of ${recorded.frames.length} (turn ${recorded.turn} recorded, ${replay.turn} replayed)`,
    )
  } else if (recorded.turn < TURNS) {
    problems.push(`${name} ended at turn ${recorded.turn}, before turn ${TURNS}`)
  }
}
for (const problem of problems) {
  console.log(`ai-replay: ${problem}`)
}
console.log(`ai-replay: ${problems.length === 0 ? 'passed' : 'FAILED'}`)
process.exit(problems.length === 0 ? 0 : 1)
