// How many runtime lanes a Web CI run takes (docs/ci.md, "Runtime scheduling and cancellation").
// Classify changes runs this before any install, so it imports nothing outside Node.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export const LANES = 6
// A pull request whose product, GRE and catalog suites all run their representative cases runs this
// many lanes: its engine specs and curated replays (always in full) fill one lane in about the time
// of the Wasm parity check, so more lanes only take more runners.
export const PR_LANES = 3

/** Lanes for a run: PR_LANES for a pull request with no suite at full breadth, otherwise LANES. */
export function laneCount(event, breadths) {
  return event === 'pull_request' && Object.values(breadths).every((breadth) => breadth === 'pr')
    ? PR_LANES
    : LANES
}

/** The runtime job's matrix entries for `count` lanes. */
export const laneMatrix = (count) =>
  Array.from({ length: count }, (_, i) => ({
    lane: `journeys-${i + 1}`,
    suite: 'journeys',
    shard: `${i + 1}/${count}`,
  }))

// `ci-lane-count.mjs <event> <product breadth> <gre breadth> <catalog breadth>`: the runtime job's
// matrix as a step output.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [event, product, gre, catalog] = process.argv.slice(2)
  console.log(`lanes=${JSON.stringify(laneMatrix(laneCount(event, { product, gre, catalog })))}`)
}
