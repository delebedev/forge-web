const maxBytes = 16 * 1024
const maxEncoded = 8192

function validateState(text: string): void {
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new Error('Position exceeds 16 KiB.')
  }
  const seen = new Set<string>()
  let cards = 0
  for (const line of text.split('\n')) {
    const key = line.split('=', 1)[0]!.toLowerCase()
    if (seen.has(key)) {
      throw new Error('Repeated position field.')
    }
    seen.add(key)
    if (
      /^(ActivePlayer=Human|ActivePhase=Main1|(Human|AI)Life=[1-9]\d{0,2}|humanlandsplayed=[01])$/i.test(
        line,
      )
    ) {
      continue
    }
    if (!/^(human|ai)(hand|battlefield|library|graveyard|exile)=/i.test(line)) {
      throw new Error('Unsupported position field or value.')
    }
    for (const card of line.slice(key.length + 1).split(';')) {
      if (
        !/^(?![Tt]:)[+\p{L}\d][\p{L}\d ':,.’!&()/-]{0,119}(?:\|Tapped)?$/u.test(card) ||
        ++cards > 100
      ) {
        throw new Error('Expected up to 100 plain card names, optionally marked |Tapped.')
      }
    }
  }
  if (!cards || !['activeplayer', 'activephase', 'humanlife', 'ailife'].every((k) => seen.has(k))) {
    throw new Error('Expected Human, Main1, both life totals and at least one card.')
  }
}

export async function positionHash(source: string): Promise<string> {
  const lines = source.split(/\r?\n/).map((line) => line.trim())
  const start = lines.indexOf('[state]')
  if (start < 0) {
    throw new Error('Expected a [state] section.')
  }
  const state = lines
    .slice(start + 1)
    .filter((line) => line && !line.startsWith('#'))
    .join('\n')
  validateState(state)
  const zipped = new Blob([state]).stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(zipped).arrayBuffer())
  const encoded = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
  if (encoded.length > maxEncoded) {
    throw new Error('Position exceeds the link limit.')
  }
  return '#v1.' + encoded
}

export async function positionConfig(hash: string) {
  if (hash.length > maxEncoded + 4) {
    throw new Error('Position exceeds the link limit.')
  }
  if (!/^#v1\.[\w-]+$/.test(hash)) {
    throw new Error('Invalid position link.')
  }
  const binary = atob(hash.slice(4).replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const output = new Uint8Array(maxBytes)
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    if (size + value.length > maxBytes) {
      await reader.cancel()
      throw new Error('Position exceeds 16 KiB.')
    }
    output.set(value, size)
    size += value.length
  }
  const state = new TextDecoder('utf-8', { fatal: true }).decode(output.subarray(0, size))
  validateState(state)
  return {
    gameType: 'puzzle' as const,
    privateMatch: true,
    challengeId: 'linked-position',
    label: 'Shared position',
    seed: 42,
    puzzleText: `[metadata]
Name:Shared position
Goal:Win
Turns:99
Difficulty:Easy
Description:Try the position.

[state]
${state}`,
  }
}
