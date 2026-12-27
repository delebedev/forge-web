export const REPLAY_PREFIX_MISSING = 'X-Replay-Prefix-Missing'
export const REPLAY_RESTART = 'X-Replay-Restart'

/** A single uninterrupted refill of the browser's retained prefix. */
export interface ReplayRestart {
  id: string
  more: boolean
}
