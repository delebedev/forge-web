import { localStore } from '@shared/browser-storage'

export type BoardViewSnapshot = { hideCardArt: boolean }
export const BOARD_VIEW_DEFAULTS: BoardViewSnapshot = { hideCardArt: false }

const ART_KEY = 'forge:gre:priority-flag:hideCardArt'
const listeners = new Set<() => void>()
let view: BoardViewSnapshot = { hideCardArt: localStore.getItem(ART_KEY) === 'true' }

function update(hideCardArt: boolean) {
  if (hideCardArt === view.hideCardArt) {
    return
  }
  view = { hideCardArt }
  for (const listener of listeners) {
    listener()
  }
}

export const boardView = {
  reload: () => update(localStore.getItem(ART_KEY) === 'true'),
  snapshot: () => view,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  setHideCardArt(hideCardArt: boolean) {
    localStore.setItem(ART_KEY, String(hideCardArt))
    update(hideCardArt)
  },
}
