import { positionHash } from '../client/src/features/challenges/position-link'

const [file, origin = 'https://forgeweb.app', extra] = Bun.argv.slice(2)
try {
  if (!file || extra !== undefined) {
    throw new Error('Usage: bun tools/position-link.ts <file.pzl | -> [origin]')
  }
  const url = new URL('/play/position', origin)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Expected an HTTP(S) origin without credentials.')
  }
  url.hash = await positionHash(await (file === '-' ? Bun.stdin : Bun.file(file)).text())
  console.log(url.href)
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Could not create position link.')
  process.exitCode = 1
}
