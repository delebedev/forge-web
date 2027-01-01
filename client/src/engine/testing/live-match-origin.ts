import type { MarkerPage } from '../runtime/browser-match-marker'

type Message = Parameters<NonNullable<MarkerPage['channel']>['post']>[0]

/** One origin's localStorage and BroadcastChannel, shared by the pages (tabs) built on it. */
export function fakeOrigin() {
  const items = new Map<string, string>()
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    keys: (prefix: string) => [...items.keys()].filter((key) => key.startsWith(prefix)),
  }
  const tabs: { listeners: ((message: Message) => void)[]; open: boolean }[] = []
  let now = 1_000_000
  /** A page; `hide(persisted)` fires its `pagehide`, `close()` also stops it answering. */
  const page = () => {
    const tab = { listeners: [] as ((message: Message) => void)[], open: true }
    tabs.push(tab)
    const hides: ((persisted: boolean) => void)[] = []
    const shows: ((persisted: boolean) => void)[] = []
    const marker: MarkerPage = {
      storage,
      channel: {
        // Like BroadcastChannel: every other open page receives it, asynchronously.
        post: (message) =>
          void queueMicrotask(() =>
            tabs
              .filter((other) => other !== tab && other.open)
              .forEach((other) => other.listeners.forEach((listener) => listener(message))),
          ),
        listen: (listener) => void tab.listeners.push(listener),
      },
      onPageHide: (listener) => void hides.push(listener),
      onPageShow: (listener) => void shows.push(listener),
      now: () => now,
      pageAge: () => now - 1_000_000,
      wait: () => new Promise((resolve) => setTimeout(resolve, 0)),
    }
    return {
      marker,
      hide: (persisted = false) => hides.forEach((listener) => listener(persisted)),
      show: (persisted = true) => shows.forEach((listener) => listener(persisted)),
      /** The page goes away; `clean` when it fired `pagehide` first. */
      close: (clean = true) => {
        if (clean) {
          hides.forEach((listener) => listener(false))
        }
        tab.open = false
      },
    }
  }
  return { items, page, advance: (ms: number) => void (now += ms) }
}
