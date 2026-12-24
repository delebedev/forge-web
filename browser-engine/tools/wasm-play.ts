// Plays one AI-vs-AI game in the WasmGC engine through its exports, without a browser.
// node browser-engine/tools/wasm-play.ts [--seed 1000] [--deck1 file] [--deck2 file] [--ai-limit 15]
//   [--module browser-engine/build/wasm] [--catalog client/public/browser-engine/catalog] [--frames out.txt]
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { framesDigest, NodeEngine, playGame } from './wasm-engine-node.ts'

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '1000' },
    deck1: {
      type: 'string',
      default: 'leyline/data/decks/26-01-10-naya-control-yunk3r-798417.txt',
    },
    deck2: {
      type: 'string',
      default: 'leyline/data/decks/26-01-26-boros-control-enderw-804485.txt',
    },
    'ai-limit': { type: 'string', default: '15' },
    module: { type: 'string', default: 'browser-engine/build/wasm' },
    catalog: { type: 'string', default: 'client/public/browser-engine/catalog' },
    frames: { type: 'string' },
  },
})

const node = await NodeEngine.load(values.module!, values.catalog!)
console.log(
  `loaded in ${node.timings.loadMs.toFixed(0)} ms, catalog ${node.catalogVersion.slice(0, 12)} in ${node.timings.initializeMs.toFixed(0)} ms`,
)
const seed = Number(values.seed)
const run = await playGame(node, {
  deck1: readFileSync(values.deck1!, 'utf8'),
  deck2: readFileSync(values.deck2!, 'utf8'),
  seed,
  matchId: `wasm-play-${seed}`,
  gameType: 'constructed',
  people: [],
  aiTimeoutSeconds: Number(values['ai-limit']),
})
console.log(
  `completed ${run.completed}; ${run.frames.length} frames (${framesDigest(run.frames).slice(0, 16)}) in ${(run.ms / 1000).toFixed(1)} s; ${run.aiTimeouts.length} AI timeouts`,
)
if (values.frames) {
  writeFileSync(values.frames, run.frames.join('\n'))
}
if (run.errors.length > 0 || !run.completed) {
  console.error(run.errors.join('\n'))
  process.exit(1)
}
process.exit(0)
