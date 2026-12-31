import type { MouseEventHandler, ReactNode } from 'react'
import type articleStyles from './AboutPage.module.css'

/** The build renders the same article without the app’s contact section. */
export function AboutArticle({
  styles = {},
  follow,
  children,
}: {
  styles?: Partial<typeof articleStyles>
  follow?: MouseEventHandler<HTMLAnchorElement>
  children?: ReactNode
}) {
  return (
    <article className={styles.article}>
      <h1>About Forge Web</h1>
      <p className={styles.lede}>
        Play Magic: The Gathering for free in your browser on a phone, tablet or computer. No
        account or download required.
      </p>
      <div className={styles.columns}>
        <section>
          <h2 id="commander" tabIndex={-1}>
            Four-player Commander
          </h2>
          <p>
            You can play Commander against three computer opponents. In{' '}
            <a href="/play/game" onClick={follow}>
              game setup
            </a>
            , choose Commander and pick a starter deck or bring your own. Select{' '}
            <strong>Four players</strong>, then <strong>Start game</strong>.
          </p>
          <p>
            Choose <strong>Duel</strong> to play one-on-one with a Commander or 60-card deck.
          </p>
        </section>
        <section>
          <h2 id="playtest">Playtest your own deck</h2>
          <p>
            If you use <a href="https://moxfield.com/">Moxfield</a> or{' '}
            <a href="https://archidekt.com/">Archidekt</a>, export your deck as text. Copy the card
            names and quantities. Deck links won’t work.
          </p>
          <p>
            <a href="/playtest" onClick={follow}>
              Paste your deck list
            </a>{' '}
            to review it and set up a game. If you’re playing Commander, check the command zone
            before selecting <strong>Play</strong>.
          </p>
        </section>
      </div>
      <section>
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
          lists every update by date. We write about building Forge Web on the{' '}
          <a href="https://forgeweb.app/blog/" target="_blank" rel="noopener noreferrer">
            blog
          </a>
          .
        </p>
        <p className={styles.affiliation}>
          An independent project, not affiliated with the Card-Forge team.
        </p>
      </section>
      {children}
      <section className={styles.faq} aria-label="Common questions">
        <h2>Questions</h2>
        <details>
          <summary>Is it free?</summary>
          <p>Yes.</p>
        </details>
        <details>
          <summary>Do I need an account?</summary>
          <p>
            No. You can play without one. Sign in with your email to save decks and keep your draft
            and sealed runs. There’s no password: we email you a code.
          </p>
        </details>
        <details>
          <summary>Can I use my phone?</summary>
          <p>
            Yes. Open Forge Web in your browser on an iPhone, Android phone or tablet. Play a duel,
            try four-player Commander against the computer or invite friends to a private table for
            two to four players.
          </p>
        </details>
      </section>
      <div className={styles.actions}>
        <a className="public-primary" href="/play/game" onClick={follow}>
          Play a game
        </a>
        <a href="/privacy" onClick={follow}>
          Privacy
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
