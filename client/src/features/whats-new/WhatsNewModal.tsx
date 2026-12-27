import { Fragment, useEffect, useState } from 'react'
import { Modal } from '@shared/ui/Modal'
import { discordLinkProps } from '@shared/community'
import { LazyCardPreviews } from '@features/changelog/LazyCardPreviews'
import { formatWhatsNewDate, splitContributorCredit, type WhatsNewDay } from './feed'
import styles from './WhatsNewModal.module.css'

export function WhatsNewModal({
  open,
  days,
  onClose,
  onPresented,
}: {
  open: boolean
  days: WhatsNewDay[]
  onClose: () => void
  onPresented: () => void
}) {
  const [feed, setFeed] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (open) {
      onPresented()
    }
  }, [onPresented, open])

  return (
    <Modal open={open} onClose={onClose} title="What's new" maxWidth="640px">
      <section className={styles.body} aria-label="What's new updates">
        <p className={styles.all}>
          {/* A full page load here would end a game running in this tab. */}
          <a href="/changelog" target="_blank" rel="noopener noreferrer">
            See every update
          </a>
        </p>
        {days.length === 0 ? (
          <p className={styles.empty}>There’s nothing new right now.</p>
        ) : (
          <div className={styles.feed} ref={setFeed}>
            {days.map((day) => (
              <article className={styles.entry} key={day.date}>
                <time className={styles.date} dateTime={day.date}>
                  {formatWhatsNewDate(day.date)}
                </time>
                {day.headline && <h3>{day.headline}</h3>}
                {day.groups.map((group) => (
                  <Fragment key={group.name}>
                    {group.name && <h4>{group.name}</h4>}
                    <ul>
                      {group.bullets.map((bullet, index) => (
                        <li key={index}>{renderBullet(bullet)}</li>
                      ))}
                    </ul>
                  </Fragment>
                ))}
              </article>
            ))}
          </div>
        )}
        <p className={styles.community}>
          Questions, ideas or a bug to discuss?{' '}
          <a {...discordLinkProps('whats-new')}>Join the Forge Web Discord ↗</a>
        </p>
      </section>
      <LazyCardPreviews entries={feed} />
    </Modal>
  )
}

function renderBullet(line: string) {
  const { text, authors } = splitContributorCredit(line)
  return (
    <>
      {text.split(/\*\*(.+?)\*\*/).map((part, index) =>
        index % 2 ? (
          <strong className="changelog-card" key={index}>
            {part}
          </strong>
        ) : (
          part
        ),
      )}
      {authors.length > 0 && (
        <span className={styles.credit}>
          {' by '}
          {authors.map((author, index) => (
            <Fragment key={author}>
              {index > 0 && ', '}
              <a href={`https://github.com/${author}`} target="_blank" rel="noopener noreferrer">
                @{author}
              </a>
            </Fragment>
          ))}
        </span>
      )}
    </>
  )
}
