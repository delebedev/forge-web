// Plays a game that only the AI plays and saves it as a replay file (docs/curated-replays.md):
//   bun run replay:record --deck a.txt --deck b.txt [--deck c.txt] [--deck d.txt] --seed 7
//     [--from 12] [--to 20] [--label "Krenko vs Atraxa"] [--out game.greplay.json] [--counts counts.json]
// Two to four decks. The format is Commander when a list names a commander. The same decks and seed play the same
// game, so record it whole once, read the printed turns, and record again with `--from` and `--to`.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'

import {
  boardBatches,
  countTurns,
  cutStretch,
  picturedCards,
  replayBundle,
  shownCards,
} from './replay-recording.ts'
import { NodeEngine, playGame } from './wasm-engine-node.ts'

const { values } = parseArgs({
  options: {
    deck: { type: 'string', multiple: true },
    seed: { type: 'string', default: '1' },
    from: { type: 'string' },
    to: { type: 'string' },
    label: { type: 'string', default: 'Forge game' },
    out: { type: 'string' },
    counts: { type: 'string' },
    module: { type: 'string', default: 'browser-engine/build/wasm' },
    catalog: { type: 'string', default: 'client/public/browser-engine/catalog' },
  },
})
const decks = (values.deck ?? []).map((file) => readFileSync(file, 'utf8'))
if (decks.length < 2 || decks.length > 4) {
  throw new Error('Name two to four decks, each with --deck')
}

const node = await NodeEngine.load(values.module!, values.catalog!)
const seed = Number(values.seed)
const [deck1, deck2, ...additionalAiDecks] = decks
const run = await playGame(node, {
  deck1: deck1!,
  deck2: deck2!,
  additionalAiDecks,
  seed,
  matchId: `recording-${seed}`,
  gameType: decks.some((deck) => /^\[commander\]/im.test(deck)) ? 'commander' : 'constructed',
  people: [],
  // The clock must never cut the AI off, or the seed would not give the same game again.
  aiTimeoutSeconds: 600,
})
if (run.errors.length > 0 || !run.completed) {
  throw new Error(run.errors.join('\n') || 'The game did not reach its end')
}

const batches = boardBatches(run.frames)
const turns = countTurns(batches)
if (values.counts) {
  writeFileSync(values.counts, JSON.stringify(turns))
} else {
  console.table(
    turns.map((turn) => ({
      ...turn,
      life: turn.life.join(' '),
      permanents: turn.permanents.join(' '),
    })),
  )
}
if (values.out) {
  const stretch = cutStretch(batches, {
    from: values.from ? Number(values.from) : undefined,
    to: values.to ? Number(values.to) : undefined,
  })
  const cards = picturedCards(
    JSON.parse(await node.engine.metadata(shownCards(stretch).join(','))),
    JSON.parse(gunzipSync(readFileSync(`${values.catalog}/card-images.json.gz`)).toString()),
  )
  const plain = Object.values(cards).filter((card) => !card.imageUrl)
  if (plain.length > 0) {
    console.warn(`No picture: ${plain.map((card) => card.name).join(', ')}`)
  }
  const text = JSON.stringify(replayBundle(stretch, cards, values.label!))
  writeFileSync(values.out, text)
  console.log(`${values.out}: ${stretch.length} batches, ${Math.round(text.length / 1000)} KB`)
}
console.log(
  `seed ${seed}: ${turns.length} turns, ${batches.length} batches, ${run.aiTimeouts.length} AI timeouts, ${Math.round(run.ms / 1000)} s`,
)
process.exit(0)
