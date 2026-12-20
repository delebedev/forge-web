import { starterDecks } from '../../content/decks/bun-starter-decks.ts'

const base = new URL(process.env.FORGE_WEB_DEV_URL ?? 'http://127.0.0.1:8080')
if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
  throw new Error('Dev provisioning requires a loopback server URL')
}
const email = process.env.FORGE_WEB_DEV_EMAIL ?? 'player@example.test'
const code = process.env.FORGE_WEB_DEV_CODE ?? '123456'
let cookie = ''

async function api(path, data) {
  const response = await fetch(new URL(path, base), {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}: ${await response.text()}`)
  }
  const session = response.headers.getSetCookie().find((value) => value.startsWith('web_session='))
  if (session) {
    cookie = session.split(';')[0]
  }
  return response.status === 204 ? null : response.json()
}

await api('/api/auth/request-code', { email })
const { playerId } = await api('/api/auth/verify', { email, code })
if (!playerId || !cookie) {
  throw new Error('Dev login did not return a player and session')
}
const existing = await api('/api/decks')
const names = new Set(existing.map((deck) => deck.name))
const ordered = starterDecks.toSorted((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
const pending = ordered.filter(({ request }) => {
  const keep = names.has(request.name)
  if (keep) {
    console.log(`Kept: ${request.name}`)
  }
  return !keep
})
for (const { request } of pending) {
  await api('/api/decks', { ...request, playerId })
  console.log(`Created: ${request.name}`)
}
console.log(`Ready: ${email} at ${base.origin}`)
