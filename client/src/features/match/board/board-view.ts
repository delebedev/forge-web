import { localStore } from '@shared/browser-storage'

export const PLAYMATS = ['Classic', 'Jade', 'Celestial', 'Ember', 'Ginkgo'] as const
export type Playmat = (typeof PLAYMATS)[number]
export type BoardViewSnapshot = { hideCardArt: boolean; playmat: Playmat }
export const BOARD_VIEW_DEFAULTS: BoardViewSnapshot = { hideCardArt: false, playmat: 'Celestial' }

const ART_KEY = 'forge:gre:priority-flag:hideCardArt'
const MAT_KEY = 'forge-web.board-view.playmat'
const listeners = new Set<() => void>()
function load(): BoardViewSnapshot {
  const saved = localStore.getItem(MAT_KEY)
  return {
    hideCardArt: localStore.getItem(ART_KEY) === 'true',
    playmat: PLAYMATS.find((name) => name === saved) ?? BOARD_VIEW_DEFAULTS.playmat,
  }
}

let view = load()

function update(next: BoardViewSnapshot) {
  if (next.hideCardArt === view.hideCardArt && next.playmat === view.playmat) {
    return
  }
  view = next
  for (const listener of listeners) {
    listener()
  }
}

export const boardView = {
  reload: () => update(load()),
  snapshot: () => view,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  setHideCardArt(hideCardArt: boolean) {
    localStore.setItem(ART_KEY, String(hideCardArt))
    update({ ...view, hideCardArt })
  },
  setPlaymat(playmat: Playmat) {
    localStore.setItem(MAT_KEY, playmat)
    update({ ...view, playmat })
  },
}
