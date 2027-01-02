# Public HTML and indexing

`bun run build` produces route-specific HTML for the public pages (including the changelog), login and
constructed and limited setup, plus `private.html`, `challenge.html`, `404.html`, `sitemap.xml` and
`seo-routes.conf`. `client/src/app/seo.ts` owns metadata for both initial HTML and
client navigation. Home, Commander and About share their initial copy with React. The contact section loads only in the app. The content inside `#app` is readable without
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

Puzzles navigation opens `/puzzles`, which links to the current UTC day's position.
Singular `/challenge/<id>` links are `noindex` and stay out of the sitemap.
nginx fills the title and description, including their social preview variants,
from the backend's `/internal/puzzle-preview/<id>` route. The generated nginx
configuration calls it through an `internal` location. The image, `noindex`
and the other tags are part of the static page.

nginx uses the generic title and description unless the reply ends with the
completion marker: the built-in SSI fallback alone can let an error or a
partial body through. The lookup has short timeouts, and `random` skips it.
Future and unknown IDs use the generic metadata, as do position hash links
and all challenge pages served by Vite preview. Puzzle HTML uses `no-store`,
including misses, so a scheduled puzzle can show its name at UTC midnight.
The app offers Try again if the position cannot load. The plural `/challenges`
launcher remains development-only.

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

[Running the server](deployment.md#pages-engine-files-and-proxy) says what a host must do with the build, including the
addresses in the generated `seo-routes.conf`. Vite preview implements the same routes for local checks; it is
not a production server.

Verify the built HTML, HTTP routes and client metadata without starting or
restarting the game server:

```sh
bun run build
bun run seo:check
bun run preview --host 127.0.0.1 --port 4173 --strictPort
```

To check named puzzle previews through nginx, run `SEO_BASE_URL=http://127.0.0.1:8080 bun run seo:check`
with your local stack's origin. Publish the original puzzles in that stack and
mount the changelog test fixture.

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
