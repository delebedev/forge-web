import type { PodCheckpoint, PodCommand, PodState } from '@contract/pod-wire'

/** Recovery material stays in the room. Screens see just one person's cards. */
export type PodScreenProps = {
  state: Omit<PodState, 'recovery'>
  send: (command: Exclude<PodCommand, { type: 'commit' }>) => void
  connected: boolean
  onLeave: () => void
}

export type PodLobbyProps = PodScreenProps & {
  invite: string
  busy: boolean
  downloadWaiting?: boolean | undefined
  start: (sets: PodCheckpoint['packSets']) => void
}
