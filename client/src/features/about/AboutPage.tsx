import type { MouseEvent } from 'react'
import { useRouter } from '@shared/router'
import { AboutArticle } from './AboutArticle'
import styles from './AboutPage.module.css'
import { productionFeedbackEnabled } from '@shared/feedback'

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
      <section className={styles.contact} aria-labelledby="contact-title">
        <div>
          <h2 id="contact-title">Get in touch</h2>
          {productionFeedback ? (
            <>
              <p>Found a bug, or have an idea? Tell us here.</p>
              <a href="https://tally.so/r/obMXDX" target="_blank" rel="noopener noreferrer">
                Open form separately
              </a>
            </>
          ) : (
            <p>
              This copy does not send reports to Forge Web. Report local issues to the person
              running it. For the maintained project, use{' '}
              <a href="https://forgeweb.app/about" target="_blank" rel="noopener noreferrer">
                Forge Web’s contact page
              </a>{' '}
              or <a href="mailto:hello@forgeweb.app">email the maintainer</a>. No GitHub account
              needed.
            </p>
          )}
        </div>
        {productionFeedback && (
          <iframe
            title="Contact Forge Web"
            src="https://tally.so/embed/obMXDX?alignLeft=1&hideTitle=1&transparentBackground=1&dynamicHeight=1"
            loading="lazy"
          />
        )}
      </section>
    </AboutArticle>
  )
}
