// The engine copy check: a match that moves to a fresh engine between two answers must go on as if it had not. A
// duel against the AI and a game between two people are played once in one engine, and once moving to a new engine
// before some of the answers. Every frame of every seat must be the same. The new engine gets the copy and the later
// messages only, as after a page reload.
// The duel then plays with an AI so slow that its time limit cuts it off, and moves again: told where it was cut off,
// the new engine must repeat what the AI did after the copy. `--without-cuts` does not tell it, so it must fail.
// The messages are the ones the parity recorder sent, so this runs after it, in `bun run engine:wasm-parity`.
// node --liftoff-only browser-engine/tools/wasm-copy.ts --jvm <dir> [--module dir] [--catalog dir] [--decks dir]
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import {
  type GameInput,
  type GameRun,
  type GameSpec,
  NodeEngine,
  firstDifference,
  playGame,
} from './wasm-engine-node.ts'

const { values } = parseArgs({
  options: {
    jvm: { type: 'string' },
    module: { type: 'string', default: 'browser-engine/build/wasm' },
    catalog: { type: 'string', default: 'client/public/browser-engine/catalog' },
    decks: { type: 'string', default: 'leyline/data/decks' },
    'without-cuts': { type: 'boolean', default: false },
  },
})

// Rows of wasm-parity/games.tsv, and the answers to move before.
const GAMES: Record<string, number[]> = {
  'human-rdw-vs-esper': [8, 16],
  'friends-burn-vs-curve': [15, 40],
}
const AI_LIMIT_SECONDS = 600
// The slow AI is cut off at every check of its clock, and plays the duel's first turns differently: the recorded
// answers fit until this frame. The copy is made before that shows.
const SLOW = { game: 'human-rdw-vs-esper', scale: 1_000_000, before: 8, untilFrames: 140 }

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
  const play = async (moves: number[], slow: Partial<GameSpec> = {}, scale = 1) => {
    const node = await fresh()
    node.engine.scaleAiClock(scale)
    const run = await playGame(node, {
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
      ...slow,
    })
    if (run.errors.length > 0 || !run.completed) {
      throw new Error(`${name}: ${run.errors.join('\n') || 'the game did not end'}`)
    }
    return run
  }
  const same = (what: string, stayed: GameRun, moved: GameRun) => {
    for (const seat of ['frames', 'guestFrames'] as const) {
      const at = firstDifference(stayed[seat], moved[seat])
      if (at >= 0) {
        failed = true
        console.log(
          `copy ${what}: ${seat} DIFFER from ${at} (${stayed[seat].length}, moved ${moved[seat].length})`,
        )
      }
    }
    console.log(`copy ${what}: ${stayed.frames.length + stayed.guestFrames.length} frames compared`)
  }
  const stayed = await play([])
  same(`${name}, moved before answers ${before.join(' and ')}`, stayed, await play(before))
  if (name === SLOW.game) {
    const { untilFrames } = SLOW
    const slow = await play([], { aiTimeoutSeconds: 15, untilFrames }, SLOW.scale)
    const copiedAt = inputs[SLOW.before - 1]!.afterFrames
    const changedAt = firstDifference(slow.frames, stayed.frames.slice(0, untilFrames))
    if (changedAt <= copiedAt) {
      failed = true
      console.log(
        `copy ${name}: the slow AI changed the game at frame ${changedAt}, not after the copy at ${copiedAt}, so it tests nothing`,
      )
    }
    const aiCuts = values['without-cuts'] ? [] : slow.aiCuts
    same(
      `${name}, its AI cut off ${slow.aiCuts.length} times`,
      slow,
      await play([], {
        untilFrames,
        aiCuts: slow.aiCuts,
        move: { before: [SLOW.before], to: fresh, aiCuts },
      }),
    )
  }
}
console.log(`copy: ${failed ? 'FAILED' : 'passed'}`)
process.exit(failed ? 1 : 0)
