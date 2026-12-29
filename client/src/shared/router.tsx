/**
 * The router store: exposes `path`, `route`, `params`, `query`, `lastMatchPath`,
 * and `navigate`, backed by `useSyncExternalStore` over History API events. The
 * application installs its route table with `installRoutes`.
 */

import { tableInvite } from '@shared/table-invite'
import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'
import { considerSessionReplay } from '@shared/observability/session-replay'
import { isPrivateTablePath } from '@shared/observability/private-path'
import { homePath, settleHome } from '@shared/home'
import { RELOAD_MS } from '@shared/release/live-release'

export interface RouterState {
  path: string
  route: string
  params: Record<string, string>
  query: URLSearchParams
  lastMatchPath: string | null
}

export interface RouterApi extends RouterState {
  navigate(path: string, replace?: boolean, entry?: { resumePuzzle: true }): void
}

/** Resolves the current `location` against the application's route table. */
export type RouteResolver = (lastMatchPath: string | null) => RouterState

/** Takes the live release at a move between pages; true when the page is reloading at its new address. */
export type PageUpdate = (from: RouterState, to: RouterState) => boolean

export class RouterStore {
  private state: RouterState = {
    path: '/',
    route: 'game',
    params: {},
    query: new URLSearchParams(),
    lastMatchPath: null,
  }
  private resolve: RouteResolver | null = null
  private update: PageUpdate = () => false
  private stopped: ReturnType<typeof setTimeout> | undefined
  private listeners = new Set<() => void>()

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', this.sync)
    }
  }

  install(resolve: RouteResolver, update?: PageUpdate): void {
    this.resolve = resolve
    this.update = update ?? this.update
    // Resolution updates the document head, so a non-browser test that defines
    // `location` without `document` keeps the initial state.
    if (typeof document !== 'undefined') {
      this.state = resolve(null)
    }
  }

  private sync = (): void => {
    clearTimeout(this.stopped)
    if (this.resolve) {
      settleHome()
      // A recorder already running on a public page cannot be unloaded by a
      // route change. Isolate private games in their own document, including Back.
      const browsing =
        tableInvite &&
        (location.pathname === '/play/game' ||
          /^\/decks(?:\/|$)/.test(location.pathname) ||
          location.pathname + location.search + location.hash === tableInvite.path)
      if (
        tableInvite
          ? !browsing
          : isPrivateTablePath(this.state.path) !== isPrivateTablePath(location.pathname)
      ) {
        location.reload()
        return
      }
      const next = this.resolve(this.state.lastMatchPath)
      if (this.update(this.state, next)) {
        // The old page stays up until the new one comes. If it never does, show the chosen page here.
        this.stopped = setTimeout(() => this.show(next), RELOAD_MS)
        return
      }
      this.show(next)
      return
    }
    this.show(this.state)
  }

  private show(state: RouterState): void {
    this.state = state
    considerSessionReplay()
    for (const listener of this.listeners) {
      listener()
    }
  }

  getSnapshot = (): RouterState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  navigate: RouterApi['navigate'] = (to, replace = false, entry): void => {
    const path = tableInvite && to === '/' ? '/play/game' : homePath(to)
    const full = location.pathname + location.search
    if (path === full) {
      return
    }
    if (replace) {
      history.replaceState(entry ?? null, '', path)
    } else {
      history.pushState(entry ?? null, '', path)
    }
    this.sync()
  }
}

/** One store per page load. */
const routerStore = new RouterStore()

/** Installs the application's route table and resolves the current location. */
export function installRoutes(resolve: RouteResolver, update?: PageUpdate): void {
  routerStore.install(resolve, update)
}

/** Stable identity, importable outside a component — `gre-session.ts` and `stores/auth.ts` navigate through this directly. */
export const reactNavigate: RouterApi['navigate'] = routerStore.navigate

const RouterContext = createContext<RouterStore | null>(null)

export function RouterProvider({ children }: { children: ReactNode }) {
  return <RouterContext.Provider value={routerStore}>{children}</RouterContext.Provider>
}

export function useRouter(): RouterApi {
  const store = useContext(RouterContext)
  if (!store) {
    throw new Error('useRouter must be used within a RouterProvider')
  }
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return { ...state, navigate: store.navigate }
}
