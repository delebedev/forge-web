import { ZodError } from 'zod'
import { FriendAvailabilitySchema, FriendStatusSchema } from '@contract/wire-schemas'
import { readJson } from '@shared/api/decoding'

/** Only an unreachable service allows a local fallback. A disabled origin stays disabled. */
export async function friendAccess(path: 'availability' | 'status', signal: AbortSignal) {
  const discover = path === 'availability'
  let response
  try {
    response = await fetch('/api/friends/' + path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      cache: 'no-store',
      credentials: discover ? 'omit' : 'same-origin',
    })
  } catch {
    return 'unreachable' as const
  }
  if (response.status >= 500) {
    return 'unreachable' as const
  }
  if (!response.ok) {
    return false
  }
  try {
    return (await readJson(response, discover ? FriendAvailabilitySchema : FriendStatusSchema))
      .enabled
  } catch (error) {
    return error instanceof SyntaxError || error instanceof ZodError
      ? false
      : ('unreachable' as const)
  }
}
