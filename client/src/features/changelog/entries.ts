/** The update history changes after each release, so the web server adds it to the built page. */
export const CHANGELOG_ENTRIES_PATH = '/changelog-entries.html'

/** Shown when the server has no history to add. */
export const CHANGELOG_UNAVAILABLE =
  '<p>The update history isn’t available right now. You can read past updates in the <a href="https://github.com/delebedev/forge-web/releases">GitHub releases</a>.</p>'

/** nginx server-side include; a server without it sends the fallback text. */
export const CHANGELOG_INCLUDE = `<!--# block name="changelog-unavailable" -->${CHANGELOG_UNAVAILABLE}<!--# endblock --><!--# include virtual="${CHANGELOG_ENTRIES_PATH}" stub="changelog-unavailable" -->`
