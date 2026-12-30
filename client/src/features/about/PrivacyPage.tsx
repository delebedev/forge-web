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
            We keep the games you play against the computer or with friends: the decks, every play
            and its timing. When a card does the wrong thing or a game gets stuck, we replay the
            game to find out why and fix it. We may keep games for good.
          </p>
          <p>
            We don’t keep who played them. Only a bug report, or an automatic report that something
            went wrong in a game, says which game it is about. We may publish totals, such as
            popular commanders.
          </p>
          <p>
            A game with friends is kept without the names typed at the table. Separately, we log
            that a table or a shared draft was open: who hosted it, the format, how many joined, how
            far a draft got, how many games you played, how they ended and how long it all took. The
            table’s lobby and the draft itself are also covered by “How you use the site” below.
          </p>
          <h2>Your account</h2>
          <p>
            You can play without one. If you sign in, we keep your email, decks, draft and sealed
            runs, and when you signed in.
          </p>
          <p>
            We may leave you a short letter in the game, for example when something you ran into is
            fixed. It’s addressed to your account or to your browser’s random ID, and we keep when
            you opened it.
          </p>
        </section>
        <section>
          <h2>Your visits</h2>
          <p>
            We log visits, what gets used and errors, along with your browser and rough location. We
            also note whether you opened Forge in a browser or as an installed app. A random ID in
            your browser, and your account if you sign in, tell us which visits belong together. A
            bug report you send carries the same IDs.
          </p>
          <p>
            We count the games you start and finish, separately from the games we keep. For
            Constructed, those counts identify a built-in deck the computer used, never a list you
            supplied for the computer. We also count when you look back or try a move in practice,
            which turn you chose, how long it took to open and whether it worked.
          </p>
          <p>
            Other companies run our sign-in emails, error reports and bug report form, and see what
            passes through them. We don’t sell your data.
          </p>
          <p>
            The company that runs our error reports also gets counts of how games run, against the
            computer or with friends: that a game loaded, broke or ended, how long loading and the
            longest wait took, whether it was won, lost or conceded and on which turn, the kind of
            game, how many played and how many of them were people, and the browser, system and
            version of our site it ran on. They don’t say which deck was played or from where. Only
            the report of a broken game says who was playing. If a game breaks, the report carries
            the game’s ID, so we can open that game, and whether it was the first to break in that
            browser tab. It also carries your browser’s random ID, and your account if you’re signed
            in, so we can write to you about it. They also get counts of sign-ins: that a code was
            sent, worked or failed, and how many accounts are new, but not whose. And they get
            counts of deck imports, that a list opened, was refused or failed, never what was in it,
            and of browsers that can’t run the game.
          </p>
          <h2>How you use the site</h2>
          <p>
            To find what’s confusing or broken, we save how our pages looked while you used them,
            and where you clicked, scrolled and moved the mouse. We can play that back later. It can
            show deck names, cards and players’ names.
          </p>
          <p>
            This stops during games. It isn’t a video of your screen, and we can’t see anything
            outside Forge Web. Text is hidden while you type it, and invite links are left out. We
            delete it within about a week, unless we keep one visit to fix a problem it shows.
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
