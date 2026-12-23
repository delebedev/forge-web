// Regenerates the GRE descriptor, its TypeScript types and the granted keyword names from
// the pinned Leyline submodule's upstream proto, rename map and keyword table. `--check`
// writes nothing and fails when a committed generated file differs.
import fs from 'node:fs/promises'
import path from 'node:path'
import protobuf from 'protobufjs'
import { KEYWORD_TABLE } from './granted-keywords.mjs'
import {
  RENAME_MAP,
  UPSTREAM_PROTO_DIR,
  UPSTREAM_PROTO_FILE,
  generatedFiles,
} from './gre-descriptor.mjs'

const rootDir = path.resolve(import.meta.dirname, '../..')
const leyline = path.join(rootDir, 'leyline')
const check = process.argv.includes('--check')
const upstreamFile = path.join(leyline, UPSTREAM_PROTO_DIR, UPSTREAM_PROTO_FILE)

const [upstreamProto, renameMap, keywordTable] = await Promise.all([
  read(upstreamFile),
  read(path.join(leyline, RENAME_MAP)),
  read(path.join(leyline, KEYWORD_TABLE)),
])
const files = generatedFiles(protobuf, { upstreamProto, renameMap, keywordTable })

if (check) {
  const stale = []
  for (const file of files) {
    const committed = await fs.readFile(path.join(rootDir, file.path), 'utf8').catch(() => null)
    if (committed !== file.content) {
      stale.push(file.path)
    }
  }
  if (stale.length > 0) {
    console.error(
      `${stale.join(', ')} does not match the pinned Leyline. Run \`bun run gre:proto\` and commit the result.`,
    )
    process.exit(1)
  }
  console.log(`${files.map((file) => file.path).join(', ')} match the pinned Leyline`)
} else {
  for (const file of files) {
    const output = path.join(rootDir, file.path)
    await fs.mkdir(path.dirname(output), { recursive: true })
    await fs.writeFile(output, file.content)
  }
  console.log(
    `generated ${files.map((file) => file.path).join(', ')} from ${path.relative(rootDir, leyline)}`,
  )
}

async function read(file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(
        `${path.relative(rootDir, file)} not found; run \`bun run bootstrap\` (or \`git -C leyline submodule update --init ${UPSTREAM_PROTO_DIR}\`)`,
      )
    }
    throw error
  }
}
