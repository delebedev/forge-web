import { localStore } from './browser-storage'

const key = 'forge-web.gameplay.manualTriggerOrder'
const listeners = new Set<() => void>()

/** Saved on this device. Full Control overrides it for the current decision only. */
export const manualTriggerOrder = {
  snapshot: () => localStore.getItem(key) === '1',
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  set(manual: boolean) {
    localStore.setItem(key, manual ? '1' : '0')
    for (const listener of listeners) {
      listener()
    }
  },
}
