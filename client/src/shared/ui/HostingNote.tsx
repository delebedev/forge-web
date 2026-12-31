import styles from './HostingNote.module.css'

/** Show the practical advice first. The trust boundary is the same for guests and hosts. */
export function HostingNote({ draft = false, hostName }: { draft?: boolean; hostName?: string }) {
  return (
    <div className={styles.note}>
      <p>
        {hostName ? `${hostName} is hosting.` : 'Keep this tab open while you host.'} Play with
        people you trust.
      </p>
      <details>
        <summary>How hosting works</summary>
        <p>
          {draft
            ? 'The host can’t see your picks on their draft screen. Their browser runs the draft, so it holds everyone’s packs and picks.'
            : 'Hosting doesn’t show anyone else’s hand on the board. The host’s browser runs the game, so it holds everyone’s hands and decks.'}{' '}
          Someone using developer tools on that device could see hidden cards.
        </p>
      </details>
    </div>
  )
}
