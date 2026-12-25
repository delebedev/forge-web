import { memo } from 'react'
import { SiteHeader } from '../../shell/SiteHeader'

/** The one current focus line shown at the top of the Changelog page. */
export const CHANGELOG_FOCUS =
  'Our focus right now: Commander. Games that finish, a clearer board, and faster turns.'

/**
 * Shared by the React route and the build's initial HTML, which holds a server-side include in
 * place of the entries. `tools/release/release_notes.py` renders the entries and escapes their text.
 * Memoized because a second render would insert the entries again and drop
 * what `CardPreviews` added to them.
 */
export const ChangelogPage = memo(function ChangelogPage({
  entries,
  className = '',
}: {
  entries: string
  className?: string
}) {
  return (
    <div className={`public-theme changelog-page ${className}`.trim()}>
      <SiteHeader>
        <nav className="site-header-links" aria-label="Main navigation">
          <a href="/">Home</a>
          <a href="/changelog" aria-current="page">
            Changelog
          </a>
          <a href="/about">About</a>
          <a href="/play/game">Play</a>
        </nav>
      </SiteHeader>
      <main className="changelog-main">
        <h1>Changelog</h1>
        <p className="changelog-focus">{CHANGELOG_FOCUS}</p>
        <p className="changelog-lede">What changed in Forge Web, day by day.</p>
        <div className="changelog-entries" dangerouslySetInnerHTML={{ __html: entries }} />
      </main>
    </div>
  )
})
