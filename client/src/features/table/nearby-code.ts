/** Nearby descriptions fit into a sequence of camera frames. Returning seats encrypt theirs. */
export interface PairSeat {
  table: string
  seat: number
  game: number
  credential: string
}

export interface ScannedCode {
  id: string
  body: string
}

type CodeMarker = 'FN1' | 'FNO1' | 'FNA1'
const CHUNK = 420
const MAX_PARTS = 32
const MAX_BYTES = 60_000
const utf8 = new TextEncoder()

function key({ credential }: PairSeat) {
  return crypto.subtle.importKey('raw', utf8.encode(credential), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])
}

// Bind the reply to this particular offer. Neither code contains a table address or ticket.
function params({ table, seat, game }: PairSeat, iv: Uint8Array<ArrayBuffer>, replyTo?: string) {
  const scope = ['forge-nearby-1', location.origin, table, seat, game, replyTo ?? null]
  return { name: 'AES-GCM', iv, additionalData: utf8.encode(JSON.stringify(scope)) }
}

const encode = (data: Uint8Array) => btoa(String.fromCharCode(...data))
const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
const nonce = () => crypto.getRandomValues(new Uint8Array(12))

export function newCodeId() {
  return encode(nonce())
}

export async function makeCode(scope: PairSeat, sdp: string, replyTo?: string) {
  const compressed = await compress(sdp)
  const iv = nonce()
  const encrypted = await crypto.subtle.encrypt(
    params(scope, iv, replyTo),
    await key(scope),
    compressed,
  )
  const id = encode(iv)
  return { id, frames: framesFor('FN1', id, encrypted) }
}

export async function readCode(scope: PairSeat, code: ScannedCode, replyTo?: string) {
  const compressed = await crypto.subtle.decrypt(
    params(scope, decode(code.id), replyTo),
    await key(scope),
    decode(code.body),
  )
  return decompress(compressed)
}

export async function makeInviteFrames(marker: 'FNO1' | 'FNA1', id: string, text: string) {
  return framesFor(marker, id, await compress(text))
}

export function readInviteFrames(code: ScannedCode) {
  return decompress(decode(code.body))
}

function compress(text: string) {
  const bytes = utf8.encode(text)
  if (!bytes.length || bytes.length > MAX_BYTES) {
    throw new Error('Invalid description')
  }
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Response(compressed).arrayBuffer()
}

function framesFor(marker: CodeMarker, id: string, bytes: ArrayBuffer) {
  const body = encode(new Uint8Array(bytes))
  const total = Math.ceil(body.length / CHUNK)
  if (total > MAX_PARTS) {
    throw new Error('Too many frames')
  }
  return Array.from({ length: total }, (_, i) =>
    [marker, id, total, i, body.slice(i * CHUNK, (i + 1) * CHUNK)].join('.'),
  )
}

export class CodeReader {
  private readonly marker: CodeMarker
  private id?: string
  private total = 0
  private readonly parts = new Map<number, string>()

  constructor(marker: CodeMarker = 'FN1') {
    this.marker = marker
  }

  read(text: string, expectedId?: string) {
    const match =
      /^(FN1|FNO1|FNA1)\.([A-Za-z0-9+/]{16})\.(\d{1,2})\.(\d{1,2})\.([A-Za-z0-9+/=]{1,420})$/.exec(
        text,
      )
    if (match && match[1] === this.marker) {
      const id = match[2]!
      const total = Number(match[3])
      const part = Number(match[4])
      if ((!expectedId || id === expectedId) && total <= MAX_PARTS && part < total) {
        if (this.id !== id || this.total !== total) {
          this.parts.clear()
        }
        this.id = id
        this.total = total
        this.parts.set(part, match[5]!)
        if (this.parts.size === total) {
          return {
            code: { id, body: Array.from({ length: total }, (_, i) => this.parts.get(i)).join('') },
          }
        }
        return { hint: `Hold steady · ${this.parts.size} of ${total} scanned` }
      }
    }
    return { hint: 'Scan the same Forge Nearby code.' }
  }
}

async function decompress(compressed: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  const reader = new Blob([compressed])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader()
  const bytes = new Uint8Array(MAX_BYTES)
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) {
      break
    }
    if (size + value.length > MAX_BYTES) {
      await reader.cancel()
      throw new Error('Description too large')
    }
    bytes.set(value, size)
    size += value.length
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))
}
