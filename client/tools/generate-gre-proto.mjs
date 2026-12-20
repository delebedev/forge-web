// Regenerates the GRE descriptor and its TypeScript types from the pinned
// Leyline submodule's upstream proto and rename map. `--check` writes nothing
// and fails when a committed generated file differs.
import fs from 'node:fs/promises'
import path from 'node:path'
import protobuf from 'protobufjs'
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

const [upstream, renameMap] = await Promise.all([
  read(upstreamFile),
  read(path.join(leyline, RENAME_MAP)),
])
const files = generatedFiles(protobuf, upstream, renameMap)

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
      `${stale.join(', ')} does not match the pinned Leyline proto. Run \`bun run gre:proto\` and commit the result.`,
    )
    process.exit(1)
  }
  console.log(`${files.map((file) => file.path).join(', ')} match the pinned Leyline proto`)
} else {
  for (const file of files) {
    const output = path.join(rootDir, file.path)
    await fs.mkdir(path.dirname(output), { recursive: true })
    await fs.writeFile(output, file.content)
  }
  console.log(
    `generated ${files.map((file) => file.path).join(', ')} from ${path.relative(rootDir, upstreamFile)}`,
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
