import { useEffect } from 'react'
import type { TableRoom } from './table-room'

export function useTableConnection(room: TableRoom) {
  useEffect(() => {
    // The browser kept this page after it gave its connection up; start afresh.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        location.reload()
      }
    }
    const warn = (event: BeforeUnloadEvent) => {
      if (room.runsGame) {
        event.preventDefault()
      }
    }
    const hide = () => room.dispose(true)
    room.open()
    window.addEventListener('pageshow', restored)
    window.addEventListener('beforeunload', warn)
    window.addEventListener('pagehide', hide)
    return () => {
      window.removeEventListener('pageshow', restored)
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('pagehide', hide)
      room.dispose()
    }
  }, [room])
}
