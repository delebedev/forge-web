import type { SoundCue } from '@features/match/board/sound-cues'
import { boardAudio } from '@features/match/board/audio'
import { BoardSounds } from '@features/match/board/board-sounds'
import type { BoardSnapshot } from '@engine/runtime/snapshot'

// A gesture acknowledges contact. Only a presented frame confirms a play.
export function createFeedback(silent: boolean, signal: AbortSignal) {
  const sounds = new BoardSounds()
  const stop = () => {
    if (!silent) {
      boardAudio.stop()
    }
  }
  function reset() {
    sounds.reset()
    stop()
  }
  if (!silent) {
    document.addEventListener('visibilitychange', reset, { signal })
    // Safari grants activation on touch release.
    for (const event of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click']) {
      window.addEventListener(event, boardAudio.unlock, { capture: true, signal })
    }
  }
  function play(cues: SoundCue[]) {
    if (!silent && cues.length) {
      boardAudio.play(cues)
    }
  }
  return {
    play,
    stop,
    reset,
    observe(board: BoardSnapshot) {
      if (silent || document.hidden || !board.connected) {
        return []
      }
      const batch = sounds.observe(board)
      if (batch.reset) {
        stop()
      }
      return batch.cues
    },
    touch: () => play(['select']),
    lift: () => play(['draw']),
    retreat: () => play(['remove']),
  }
}
