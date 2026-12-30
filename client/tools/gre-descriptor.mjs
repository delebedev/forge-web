// Builds the files generated from Leyline: the GRE message descriptor
// (`client/src/engine/generated/messages.json`), the TypeScript types rendered from it and
// the keyword and optional prompt tables. The descriptor is built the way Leyline
// builds its `messages.proto`: the upstream proto rewritten by Leyline's rename
// map with `sed`, then parsed by protobufjs. Shared by `gre:proto` and the
// Leyline pin workflow so both produce identical bytes.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { TYPES_PATH, typesSource } from './gre-types.mjs'
import { GRANTED_KEYWORDS_PATH, grantedKeywordsSource } from './granted-keywords.mjs'
import { OPTIONAL_PROMPTS_PATH, optionalPromptsSource } from './optional-prompts.mjs'

export const DESCRIPTOR_PATH = 'client/src/engine/generated/messages.json'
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
// a copy installed outside the repository. Returns every generated file, so
// `gre:proto` and the pin workflow write the same set.
export function generatedFiles(
  protobuf,
  { upstreamProto, renameMap, keywordTable, optionalCatalog },
) {
  const { root } = protobuf.parse(renameProto(upstreamProto, renameMap))
  const descriptor = root.toJSON()
  return [
    { path: DESCRIPTOR_PATH, content: `${JSON.stringify(descriptor)}\n` },
    { path: TYPES_PATH, content: typesSource(descriptor) },
    { path: OPTIONAL_PROMPTS_PATH, content: optionalPromptsSource(optionalCatalog) },
    { path: GRANTED_KEYWORDS_PATH, content: grantedKeywordsSource(keywordTable) },
  ]
}
