import { useEffect } from 'react'
import { useDecksSnapshot } from './decks-hooks'
import { decksStore } from './decks-store'
import styles from './DecksView.module.css'

/** Says once that decks made without an account are in the account now. */
export function MovedDecks() {
  const { moved } = useDecksSnapshot()
  useEffect(() => {
    if (!moved) {
      return
    }
    const timer = setTimeout(() => decksStore.movedShown(), 6000)
    return () => clearTimeout(timer)
  }, [moved])
  return moved ? (
    <p role="status" className={styles.deleted}>
      {moved === 1
        ? 'The deck from this browser is now in your account.'
        : `${moved} decks from this browser are now in your account.`}
    </p>
  ) : null
}
