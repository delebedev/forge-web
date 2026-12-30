// The publishers' check of a built static release, run before it ships: every asset in
// browser-engine/release.json must be present at browser-engine/<path> with the manifest's size and SHA-256.
// Usage: node tools/release/check-release-assets.mjs <static root, e.g. dist or client/public>
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Each asset the publishers would reject, as a message; empty when the release passes. */
export function releaseAssetProblems(root) {
  const engine = join(root, 'browser-engine')
  const manifest = JSON.parse(readFileSync(join(engine, 'release.json'), 'utf8'))
  if (manifest.schemaVersion !== 2) {
    return [`release.json: schemaVersion ${manifest.schemaVersion}, expected 2`]
  }
  // A later page finds this engine by its id.
  const own = join(engine, 'releases', `${manifest.releaseId}.json`)
  if (
    !existsSync(own) ||
    readFileSync(own, 'utf8') !== readFileSync(join(engine, 'release.json'), 'utf8')
  ) {
    return [`releases/${manifest.releaseId}.json: missing or not the same as release.json`]
  }
  return manifest.assets.flatMap(({ path, bytes, sha256 }) => {
    if (isAbsolute(path) || path.split('/').includes('..')) {
      return [`${path}: invalid asset path`]
    }
    const file = join(engine, path)
    if (!existsSync(file)) {
      return [`${path}: missing at browser-engine/${path}`]
    }
    const data = readFileSync(file)
    const actual = createHash('sha256').update(data).digest('hex')
    return data.byteLength === bytes && actual === sha256
      ? []
      : [
          `${path}: ${data.byteLength} bytes, sha256 ${actual}; the manifest has ${bytes} bytes, sha256 ${sha256}`,
        ]
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2]
  if (!root) {
    console.error('Usage: check-release-assets.mjs <static root>')
    process.exit(2)
  }
  const problems = releaseAssetProblems(root)
  for (const problem of problems) {
    console.error(`Release asset check: ${problem}`)
  }
  if (problems.length > 0) {
    process.exit(1)
  }
  console.log(
    `Release asset check: every asset in ${join(root, 'browser-engine/release.json')} matches`,
  )
}
