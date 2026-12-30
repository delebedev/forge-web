import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '@shared/react/cx'
import { useDecksSnapshot } from './decks-hooks'
import { decksStore } from './decks-store'
import styles from './DecksView.module.css'

/** Says once that decks made without an account are in the account now, also over an open deck. */
export function MovedDecks() {
  const { moved } = useDecksSnapshot()
  useEffect(() => {
    if (!moved) {
      return
    }
    const timer = setTimeout(() => decksStore.movedShown(), 6000)
    return () => clearTimeout(timer)
  }, [moved])
  if (!moved) {
    return null
  }
  return createPortal(
    <p role="status" className={cx('public-theme', styles.deleted, styles.moved)}>
      {moved === 1
        ? 'The deck from this browser is now in your account.'
        : `${moved} decks from this browser are now in your account.`}
    </p>,
    document.body,
  )
}
