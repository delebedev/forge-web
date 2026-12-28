# Public HTML and indexing

`bun run build` produces route-specific HTML for the public pages (including the changelog), login and
constructed and limited setup, plus `private.html`, `404.html`, `sitemap.xml` and
`seo-routes.conf`. `client/src/app/seo.ts` owns metadata for both initial HTML and
client navigation. Home and About share their introduction and article with React. The host-specific contact form loads only in the app. The content inside `#app` is readable without
JavaScript. An inline script in `<head>` marks the document before first paint,
so a visitor running JavaScript sees the plain background, not the introduction,
until React replaces it. The 404
document renders `NotFoundPage` itself at build time. Its scoped stylesheet
loads in the initial HTML so the public theme also works without JavaScript.

Public pages use self-referencing canonical URLs. The retired `/watch` addresses redirect
permanently to `/`, and the retired `/roadmap` addresses redirect permanently to `/changelog`. Account pages and unavailable
routes use `noindex`. The three unlisted invite routes share `private.html` and
stay out of the sitemap. The product server controls whether a table can open. Robots allows
crawling so search engines can read those directives. Authentication still
protects account data. The sitemap contains only public canonical pages;
`lastmod` is omitted until accurate content modification dates are available.

The eight singular `/challenge/<versioned-id>` links, `/challenge/random`, and
UUID `/challenge/<id>` links serve initial HTML with `noindex`. The public
Daily puzzle navigation opens the current UTC day's bundled position; these
links stay out of the sitemap. Unknown non-UUID IDs return 404; a UUID, from the retired generated
puzzles, says in the app that the puzzle is no longer available. The older plural
`/challenges` launcher and detail URLs remain
development-only and return 404 in production.

## Blog

About links to [the blog](https://forgeweb.app/blog/) in the initial HTML. The blog serves
its own pages and sitemap under `/blog/`. The app's `robots.txt` lists both sitemaps so
publishing a post does not require rebuilding the app.

## Changelog

`/changelog` is built like the other public pages, except that its entries change after each
release without a build. `changelog.html` holds an nginx server-side include for
`/changelog-entries.html`, and `seo-routes.conf` maps that to
`/usr/share/nginx/content/changelog-entries.html`, an internal location outside the build. The
[release-notes job](release-notes.md) writes the file. So the entries are in the initial HTML,
beside the current build's styles and scripts. If the file is missing, or the server does not
process includes, the page links to the GitHub releases instead.

React shows the entries that arrived in the HTML, so links to `/changelog` load the page in full
instead of navigating in the client. Each day has the address `/changelog#YYYY-MM-DD`. The
preview server and `bun run seo:check` stand in for the include with the file named by
`CHANGELOG_ENTRIES`; the check defaults to `client/tools/fixtures/changelog-entries.html`.

## Serving the build

The [nginx example](examples/nginx.conf) serves a self-hosted build with `dist/`
mounted at `/usr/share/nginx/html` and the product server at `backend:8080`.
To fill the changelog, also mount a directory with
`changelog-entries.html` at `/usr/share/nginx/content`.
The generated `seo-routes.conf` must be included inside the server block.
It serves public pages directly, preserves private SPA deep links, redirects
HTML/trailing-slash aliases, and returns HTTP 404 with `404.html` for unknown
URLs and parked routes. Do not add a blanket `/index.html` fallback.

If another host serves the static build, preserve that same routing contract.
Vite preview implements it for local checks; Vite preview is not a production
server. Existing production infrastructure must adopt these serving rules
when deploying this branch. Building HTML alone cannot fix an edge that still
rewrites every request to `/index.html`.

Verify the built HTML, HTTP routes and client metadata without starting or
restarting the game server:

```sh
bun run build
bun run seo:check
bun run preview --host 127.0.0.1 --port 4173 --strictPort
```

After deployment, check the initial HTML and HTTP status for `/`, `/about`,
one `/challenge/<versioned-id>` link, `/challenges`, `/login`, a private deep link and a missing
URL. Check `robots.txt` and `sitemap.xml`, then submit the sitemap in Search
Console. Staging hosts should require access or send a host-wide
`X-Robots-Tag: noindex`; the public sitemap and canonical URLs use
`https://forgeweb.app`.

## Social preview artwork

`client/public/og-image.png` was created with OpenAI image generation on October 16,
2026 for Forge Web. It uses the current charcoal and clay palette, the geometric
brand mark, and original abstract card backs. No external card artwork was used.
Its 1730 × 909 dimensions and description live in `client/src/app/seo.ts`.
