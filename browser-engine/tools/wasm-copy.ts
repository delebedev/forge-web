// The engine copy check: a match that moves to a fresh engine between two answers must go on as if it had not. A
// duel against the AI and a game between two people are played once in one engine, and once moving to a new engine
// before some of the answers. Every frame of every seat must be the same. The new engine gets the copy and the later
// messages only, as after a page reload.
// The messages are the ones the parity recorder sent, so this runs after it, in `bun run engine:wasm-parity`.
// node --liftoff-only browser-engine/tools/wasm-copy.ts --jvm <dir> [--module dir] [--catalog dir] [--decks dir]
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { type GameInput, NodeEngine, playGame } from './wasm-engine-node.ts'

const { values } = parseArgs({
  options: {
    jvm: { type: 'string' },
    module: { type: 'string', default: 'browser-engine/build/wasm' },
    catalog: { type: 'string', default: 'client/public/browser-engine/catalog' },
    decks: { type: 'string', default: 'leyline/data/decks' },
  },
})

// Rows of wasm-parity/games.tsv, and the answers to move before.
const GAMES: Record<string, number[]> = {
  'human-rdw-vs-esper': [8, 16],
  'friends-burn-vs-curve': [15, 40],
}
const AI_LIMIT_SECONDS = 600

const fresh = () => NodeEngine.load(values.module!, values.catalog!, { images: true })
const deck = (file: string) => readFileSync(path.join(values.decks!, file), 'utf8')
const lines = (file: string) =>
  readFileSync(path.join(values.jvm!, file), 'utf8').split('\n').filter(Boolean)

let failed = false
for (const row of lines('games.tsv').map((line) => line.split('\t'))) {
  const [name, seed, deck1, deck2, gameType] = row as [string, string, string, string, string]
  const before = GAMES[name]
  if (!before) {
    continue
  }
  const inputs: GameInput[] = lines(`${name}.inputs`).map((line) => {
    const [afterFrames, payload, seat] = line.split('\t')
    return { afterFrames: Number(afterFrames), payload: payload!, seat: Number(seat ?? 1) }
  })
  const play = async (moves: number[]) => {
    const run = await playGame(await fresh(), {
      deck1: deck(deck1),
      deck2: deck(deck2),
      seed: Number(seed),
      // The recorded messages carry it.
      matchId: `parity-${name}`,
      gameType: 'constructed',
      people: gameType === 'human-vs-human' ? [1, 2] : [1],
      inputs,
      aiTimeoutSeconds: AI_LIMIT_SECONDS,
      move: { before: moves, to: fresh },
    })
    if (run.errors.length > 0 || !run.completed) {
      throw new Error(`${name}: ${run.errors.join('\n') || 'the game did not end'}`)
    }
    return [run.frames, run.guestFrames]
  }
  const [stayed, moved] = [await play([]), await play(before)]
  stayed.forEach((frames, guest) => {
    const at = frames.findIndex((frame, index) => frame !== moved[guest]![index])
    if (at >= 0 || frames.length !== moved[guest]!.length) {
      failed = true
      console.log(
        `copy ${name}: seat ${guest + 1} DIFFERS from frame ${at} (${frames.length} frames, moved ${moved[guest]!.length})`,
      )
    }
  })
  console.log(
    `copy ${name}: ${stayed.flat().length} frames, moved before answers ${before.join(' and ')}`,
  )
}
console.log(`copy: ${failed ? 'FAILED' : 'passed'}`)
process.exit(failed ? 1 : 0)
