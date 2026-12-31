import type { PodPerson } from '@contract/pod-wire'
import { browserHint } from '@engine/worker/browser-support'
import { Button } from '@shared/ui/Button'
import type { PodScreenProps } from './pod-screen'
import styles from './PodOpponents.module.css'

function opponentStatus(person: PodPerson): string {
  if (!person.connected) {
    return 'Disconnected'
  }
  if (person.playing) {
    return 'In a game'
  }
  return person.ready ? 'Ready to play' : 'Building a deck'
}

export function PodOpponents({
  state,
  send,
  connected,
  onLeave,
  onEdit,
}: PodScreenProps & { onEdit: () => void }) {
  const { people, you, host, deck } = state
  const submitted = deck !== null
  const self = people.find(({ seat }) => seat === you)
  const opponents = people.filter(({ seat }) => seat !== you)
  const hint = browserHint('draft-opponents')
  const canEdit = connected && self?.connected && !self.playing
  const canChallenge = canEdit && submitted && self.ready

  return (
    <section className={styles.screen} aria-labelledby="pod-opponents-title">
      <header className={styles.header}>
        <div>
          <h1 id="pod-opponents-title">Choose an opponent</h1>
          <p>{submitted ? 'Your deck is ready.' : 'Finish your deck to challenge a player.'}</p>
        </div>
        <div className={styles.actions}>
          <Button variant="secondary" disabled={!canEdit} onClick={onEdit}>
            Edit deck
          </Button>
          <Button variant="secondary" onClick={onLeave}>
            {you === host ? 'Close pod' : 'Leave pod'}
          </Button>
        </div>
      </header>
      {hint && <p className={styles.hint}>{hint}</p>}
      {!opponents.length && <p role="status">There’s nobody else in the pod.</p>}
      <ul className={styles.opponents} aria-label="Opponents">
        {opponents.map((person) => {
          const { seat, name } = person
          const outgoing = self?.challenging === seat
          const incoming = person.challenging === you
          const available = person.connected && person.ready && !person.playing
          return (
            <li key={seat} className={styles.opponent}>
              <div className={styles.name}>
                <strong>{name}</strong>
                <p>
                  {outgoing
                    ? 'Challenge sent'
                    : incoming && available
                      ? 'Challenged you'
                      : opponentStatus(person)}
                </p>
              </div>
              {outgoing ? (
                <Button
                  variant="secondary"
                  disabled={!canChallenge}
                  aria-label={`Withdraw challenge to ${name}`}
                  onClick={() => send({ type: 'challenge', seat: null })}
                >
                  Withdraw challenge
                </Button>
              ) : (
                available && (
                  <Button
                    variant={incoming ? 'primary' : 'secondary'}
                    disabled={!canChallenge}
                    aria-label={incoming ? `Accept challenge from ${name}` : `Challenge ${name}`}
                    onClick={() => send({ type: 'challenge', seat })}
                  >
                    {incoming ? 'Accept challenge' : 'Challenge'}
                  </Button>
                )
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
