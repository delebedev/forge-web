import type { MouseEvent } from 'react'
import { useRouter } from '@shared/router'
import { AboutArticle } from './AboutArticle'
import styles from './AboutPage.module.css'
import { productionFeedbackEnabled } from '@shared/feedback'
import { discordLinkProps } from '@shared/community'

/** Content for the shared public page shell. */
export function AboutPage() {
  const router = useRouter()
  const productionFeedback = productionFeedbackEnabled()
  function follow(event: MouseEvent<HTMLAnchorElement>): void {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    router.navigate(event.currentTarget.getAttribute('href')!)
  }
  return (
    <AboutArticle styles={styles} follow={follow}>
      <section aria-labelledby="contact-title">
        <h2 id="contact-title" tabIndex={-1}>
          Contact
        </h2>
        {!productionFeedback && (
          <p>
            This copy does not send reports to Forge Web. Report local issues to the person running
            it.
          </p>
        )}
        <p>
          Email <a href="mailto:hello@forgeweb.app">hello@forgeweb.app</a> or{' '}
          <a {...discordLinkProps('about')}>join the Forge Web Discord</a>.
        </p>
      </section>
    </AboutArticle>
  )
}
