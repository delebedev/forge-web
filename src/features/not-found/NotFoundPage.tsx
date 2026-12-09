import { SiteHeader } from '../../shell/SiteHeader'

/** Shared by the React route and the build's HTTP 404 document. */
export function NotFoundPage() {
  return (
    <div className="public-theme public-not-found">
      <SiteHeader>
        <nav className="site-header-links" aria-label="Main navigation">
          <a href="/about">About Forge Web</a>
        </nav>
      </SiteHeader>
      <main className="public-not-found-content">
        <h1>Page not found</h1>
        <p>The link may be broken or out of date.</p>
        <a className="public-primary" href="/">
          Go to the home page
        </a>
        <p className="public-not-found-code">Error 404</p>
      </main>
    </div>
  )
}
