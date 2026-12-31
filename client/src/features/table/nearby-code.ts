/** A reconnect code carries one authenticated description, split across camera frames. */
export interface PairSeat {
  table: string
  seat: number
  game: number
  credential: string
}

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

export async function makeCode(scope: PairSeat, sdp: string, replyTo?: string) {
  const bytes = utf8.encode(sdp)
  if (!bytes.length || bytes.length > MAX_BYTES) {
    throw new Error('Invalid description')
  }
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    params(scope, iv, replyTo),
    await key(scope),
    await new Response(compressed).arrayBuffer(),
  )
  const body = encode(new Uint8Array(encrypted))
  const total = Math.ceil(body.length / CHUNK)
  if (total > MAX_PARTS) {
    throw new Error('Too many frames')
  }
  const id = encode(iv)
  const frames = Array.from({ length: total }, (_, i) =>
    ['FN1', id, total, i, body.slice(i * CHUNK, (i + 1) * CHUNK)].join('.'),
  )
  return { id, frames }
}

export class CodeReader {
  private id?: string
  private total = 0
  private readonly parts = new Map<number, string>()

  read(text: string) {
    const match = /^FN1\.([A-Za-z0-9+/]{16})\.(\d{1,2})\.(\d{1,2})\.([A-Za-z0-9+/=]{1,420})$/.exec(
      text,
    )
    if (match) {
      const id = match[1]!
      const total = Number(match[2])
      const part = Number(match[3])
      if (total <= MAX_PARTS && part < total) {
        if (this.id !== id || this.total !== total) {
          this.parts.clear()
        }
        this.id = id
        this.total = total
        this.parts.set(part, match[4]!)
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

export async function readCode(
  scope: PairSeat,
  code: { id: string; body: string },
  replyTo?: string,
) {
  const compressed = await crypto.subtle.decrypt(
    params(scope, decode(code.id), replyTo),
    await key(scope),
    decode(code.body),
  )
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
