// Builds the GRE message descriptor (`src/engine/generated/messages.json`) the
// way Leyline builds its `messages.proto`: the upstream proto rewritten by
// Leyline's rename map with `sed`, then parsed by protobufjs. Shared by
// `gre:proto` and the Leyline pin workflow so both produce identical bytes.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

export const DESCRIPTOR_PATH = 'src/engine/generated/messages.json'
// Inside the Leyline repository.
export const UPSTREAM_PROTO_DIR = 'proto/upstream'
export const UPSTREAM_PROTO_FILE = 'messages.proto'
export const RENAME_MAP = 'proto/rename-map.sed'

export function renameProto(upstreamProto, renameMap) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gre-proto-'))
  try {
    const script = path.join(dir, 'rename-map.sed')
    writeFileSync(script, renameMap)
    return execFileSync('sed', ['-f', script], {
      input: upstreamProto,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// `protobuf` is the protobufjs module, passed in so the pin workflow can supply
// a copy installed outside the repository.
export function descriptorJson(protobuf, upstreamProto, renameMap) {
  const { root } = protobuf.parse(renameProto(upstreamProto, renameMap))
  return `${JSON.stringify(root.toJSON())}\n`
}
