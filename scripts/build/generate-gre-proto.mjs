// Regenerates the GRE descriptor from the pinned Leyline submodule's upstream
// proto and rename map. `--check` writes nothing and fails when the committed
// descriptor differs.
import fs from 'node:fs/promises'
import path from 'node:path'
import protobuf from 'protobufjs'
import {
  DESCRIPTOR_PATH,
  RENAME_MAP,
  UPSTREAM_PROTO_DIR,
  UPSTREAM_PROTO_FILE,
  descriptorJson,
} from './gre-descriptor.mjs'

const rootDir = path.resolve(import.meta.dirname, '../..')
const leyline = path.join(rootDir, 'leyline')
const check = process.argv.includes('--check')
const output = path.join(rootDir, DESCRIPTOR_PATH)
const upstreamFile = path.join(leyline, UPSTREAM_PROTO_DIR, UPSTREAM_PROTO_FILE)

const [upstream, renameMap] = await Promise.all([
  read(upstreamFile),
  read(path.join(leyline, RENAME_MAP)),
])
const descriptor = descriptorJson(protobuf, upstream, renameMap)

if (check) {
  const committed = await fs.readFile(output, 'utf8').catch(() => null)
  if (committed !== descriptor) {
    console.error(
      `${DESCRIPTOR_PATH} does not match the pinned Leyline proto. Run \`bun run gre:proto\` and commit the result.`,
    )
    process.exit(1)
  }
  console.log(`${DESCRIPTOR_PATH} matches the pinned Leyline proto`)
} else {
  await fs.mkdir(path.dirname(output), { recursive: true })
  await fs.writeFile(output, descriptor)
  console.log(`generated ${DESCRIPTOR_PATH} from ${path.relative(rootDir, upstreamFile)}`)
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
