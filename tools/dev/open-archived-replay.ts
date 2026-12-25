// Turns a file from the replay archive into the `.greplay.json` that /play/replay opens.
// Usage: bun tools/dev/open-archived-replay.ts <game.jsonl.zst> [output.greplay.json]
import { unpackReplay } from '../../server/replays/archive.ts'

const [file, output] = process.argv.slice(2)
if (!file) {
  console.error(
    'Usage: bun tools/dev/open-archived-replay.ts <game.jsonl.zst> [output.greplay.json]',
  )
  process.exit(1)
}
const replay = await unpackReplay(await Bun.file(file).bytes())
const target = output ?? `${replay.matchId}.greplay.json`
await Bun.write(target, JSON.stringify(replay))
console.log(target)
