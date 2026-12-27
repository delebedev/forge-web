import { REPLAY_RESTART, type ReplayRestart } from '@contract/replay-delivery'
import { DEVICE_ID_HEADER, deviceId } from '@shared/device-id'

const UPLOAD_TIMEOUT_MS = 5_000

export function uploadReplayChunk(
  upload: typeof fetch,
  matchId: string,
  afterSeq: number,
  body: string,
  signal: AbortSignal,
  restart?: ReplayRestart,
): Promise<Response> {
  return upload.call(globalThis, `/api/browser-replays/${encodeURIComponent(matchId)}/chunks`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      [DEVICE_ID_HEADER]: deviceId(),
      'X-Replay-After-Seq': String(afterSeq),
      ...(restart && { [REPLAY_RESTART]: `${restart.id}:${restart.more ? 'more' : 'final'}` }),
    },
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(UPLOAD_TIMEOUT_MS)]),
  })
}

export function retryAfterMs(value: string | null | undefined, now: number): number | undefined {
  if (!value?.trim()) {
    return undefined
  }
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000
  }
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined
}
