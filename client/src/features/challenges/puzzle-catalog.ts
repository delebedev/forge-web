import { useCallback, useEffect, useState } from 'react'
import { PuzzleCatalogSchema, type PuzzleCatalog } from '@contract/wire-schemas'
import { readJson } from '@shared/api/decoding'
import { liveRelease } from '@shared/release/live-release'
import { utcDay } from './daily-progress'

const DAY_MS = 86_400_000
const REQUEST_TIMEOUT_MS = 8000

type ObservedCatalog = PuzzleCatalog & { receivedAt: number }

export function catalogDayAt(catalog: ObservedCatalog, monotonicTime = performance.now()): string {
  return utcDay(new Date(Date.parse(catalog.asOf) + monotonicTime - catalog.receivedAt))
}

export async function loadPuzzleCatalog(signal?: AbortSignal): Promise<ObservedCatalog> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const response = await fetch('/api/puzzles', {
    credentials: 'omit',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!response.ok) {
    if (response.status === 404) {
      void liveRelease.pageFailed()
    }
    throw new Error('The puzzle list could not be loaded.')
  }
  return { ...(await readJson(response, PuzzleCatalogSchema)), receivedAt: performance.now() }
}

export function usePuzzleCatalog(enabled = true) {
  const [catalog, setCatalog] = useState<ObservedCatalog | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((previous) => previous + 1), [])
  useEffect(() => {
    if (!enabled) {
      return
    }
    let request: AbortController | undefined
    let timer: ReturnType<typeof setTimeout>
    function refresh() {
      clearTimeout(timer)
      timer = setTimeout(refresh, DAY_MS - (Date.now() % DAY_MS))
      request?.abort()
      const current = (request = new AbortController())
      setFailed(false)
      void loadPuzzleCatalog(current.signal)
        .then(
          (feed) => {
            if (!current.signal.aborted) {
              setCatalog(feed)
              clearTimeout(timer)
              timer = setTimeout(refresh, DAY_MS - (Date.parse(feed.asOf) % DAY_MS))
            }
          },
          () => {
            if (!current.signal.aborted) {
              setFailed(true)
            }
          },
        )
        .finally(() => {
          if (request === current) {
            request = undefined
          }
        })
    }
    function visible() {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', visible)
    return () => {
      request?.abort()
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [attempt, enabled])
  return { catalog, failed, retry }
}
