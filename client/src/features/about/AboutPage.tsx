import type { MouseEvent } from 'react'
import { useRouter } from '@shared/router'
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
    <article className={styles.article}>
      <h1>About Forge Web</h1>
      <p className={styles.lede}>
        Forge Web lets you play Magic: The Gathering in your browser for free. Pick a deck and play,
        or watch a game first.
      </p>
      <div className={styles.columns}>
        <section>
          <h2>Play</h2>
          <p>
            Play Standard or Commander against one computer opponent. On desktop, you can also pick
            a Commander deck and face three computer opponents at the same table. There’s nothing to
            install and you don’t need an account.
          </p>
          <h2>Watch</h2>
          <p>
            The home page plays complete games between two computer players, one after another.
            Anyone can watch.
          </p>
          <a href="/" onClick={follow}>
            Watch a game
          </a>
        </section>
        <section>
          <h2>Your decks</h2>
          <p>
            Paste a decklist and play it. Sign in to save decks to your library. Constructed play
            covers Standard and Commander for now.
          </p>
          <h2>Built on Forge</h2>
          <p>
            Games run on{' '}
            <a href="https://github.com/Card-Forge/forge" target="_blank" rel="noopener noreferrer">
              Card-Forge
            </a>
            , the community’s open-source rules engine, right in your browser.
          </p>
          <p>
            Forge Web’s{' '}
            <a
              href="https://github.com/delebedev/forge-web"
              target="_blank"
              rel="noopener noreferrer"
            >
              source is on GitHub
            </a>
            . Code, puzzles and fixes to the docs are welcome.
          </p>
          <p>
            The{' '}
            <a href="/changelog" target="_blank" rel="noopener noreferrer">
              changelog
            </a>{' '}
            lists every update by date.
          </p>
          <p className={styles.affiliation}>
            An independent project, not affiliated with the Card-Forge team.
          </p>
        </section>
      </div>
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
      <section className={styles.faq} aria-label="Common questions">
        <h2>Questions</h2>
        <details>
          <summary>Is it free?</summary>
          <p>Yes. Watching and playing are free.</p>
        </details>
        <details>
          <summary>Do I need an account?</summary>
          <p>
            No. You can watch and play without one. Sign in with your email to save decks, draft and
            vote on the roadmap. There’s no password: we email you a code.
          </p>
        </details>
        <details>
          <summary>Can I use my phone?</summary>
          <p>
            You can play a duel on your phone. For four-player Commander, open Forge Web on a
            desktop.
          </p>
        </details>
      </section>
      <div className={styles.actions}>
        <a className="public-primary" href="/play/game" onClick={follow}>
          Play a game
        </a>
      </div>
      <footer className={styles.disclaimer}>
        Not affiliated with, endorsed, sponsored, or approved by Wizards of the Coast LLC. Magic:
        The Gathering and MTG are trademarks of Wizards of the Coast LLC. Card images and mana
        symbols are copyright Wizards of the Coast.
      </footer>
    </article>
  )
}
