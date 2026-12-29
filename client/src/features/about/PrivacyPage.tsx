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
            We record and keep the games you play against the computer: the decks, every play and
            its timing. We may keep them for good: they help us fix bugs and make the game better.
            We also count when you look back or try a move in practice, which turn you chose, how
            long it took to open and whether it worked. We may publish totals, such as popular
            commanders. We never publish who played what.
          </p>
          <p>
            We don’t record games with friends. We only log that a table was open: who hosted it,
            the format, how many joined, how many games you played, how they ended and how long it
            all took.
          </p>
          <h2>Your account</h2>
          <p>
            You can play without one. If you sign in, we keep your email, decks, draft and sealed
            runs, and a record of your sign-ins.
          </p>
        </section>
        <section>
          <h2>Your visits</h2>
          <p>
            We log visits, what gets used and errors, along with your browser and rough location. We
            also record whether you opened Forge in a browser or as an installed app. A random ID in
            your browser, and your account if you sign in, tell us which visits and games belong
            together. A bug report you send carries the same IDs.
          </p>
          <p>
            For a few visits, and from the moment you start or continue a draft or sealed pool, we
            also record what the page shows, such as deck names and cards. Private tables are never
            recorded. Text is hidden while you type it. We delete these recordings within about a
            week, unless we keep one to fix a problem it shows.
          </p>
          <p>
            Other companies run our sign-in emails, error reports and bug report form, and see what
            passes through them. We don’t sell your data.
          </p>
          <h2>Want it deleted?</h2>
          <p>
            Write to <a href="mailto:hello@forgeweb.app">hello@forgeweb.app</a>. If you play without
            an account, tell us when you played and with which decks, so we can find your games.
          </p>
        </section>
      </div>
    </article>
  )
}
