import styles from './AboutPage.module.css'

/** What forgeweb.app keeps, for players. `docs/analytics.md` is the detail behind each sentence. */
export function PrivacyPage() {
  return (
    <article className={styles.article}>
      <h1>Privacy</h1>
      <p className={styles.lede}>What forgeweb.app keeps about you and your games.</p>
      <div className={styles.columns}>
        <section>
          <h2>Your games</h2>
          <p>
            We keep the games you play, against the computer or with friends: the decks, every play
            and its timing. We use them to find and fix problems, and may keep them for good. We
            don’t keep who played them, unless you report a bug or something goes wrong in the game.
            We may publish totals, such as popular commanders.
          </p>
          <h2>Your account</h2>
          <p>
            You can play without one. If you sign in, we keep your email, decks, draft and sealed
            runs, and when you signed in.
          </p>
          <h2>Your visits</h2>
          <p>
            We log visits, what you use, how games and friends’ tables go, and what breaks, along
            with your browser and rough location. A random ID in your browser, and your account if
            you sign in, tell us which visits belong together. If something breaks, we may leave you
            a letter in the game.
          </p>
        </section>
        <section>
          <h2>How you use the site</h2>
          <p>
            Outside games, we save how our pages looked and where you clicked, scrolled and moved
            the mouse, and can play that back. It can show deck names, cards and players’ names.
            Text is hidden while you type it. We delete it within about a week, unless we keep one
            visit to fix a problem.
          </p>
          <h2>Other companies</h2>
          <p>
            Other companies run our sign-in emails, error and game health reports, and bug report
            form, and see what passes through them. We don’t sell your data.
          </p>
          <h2>Want it deleted?</h2>
          <p>
            Write to <a href="mailto:hello@forgeweb.app">hello@forgeweb.app</a>. We can delete your
            account, your visits and your reports, and any game that a bug report or an automatic
            report names. If you play without an account, tell us when you played and with which
            decks, so we can find your visits. We keep no link to your other games, so we don’t look
            those up.
          </p>
        </section>
      </div>
    </article>
  )
}
