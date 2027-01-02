import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AboutArticle } from '../src/features/about/AboutArticle'
import { ChangelogPage } from '../src/features/changelog/ChangelogPage'
import { CHANGELOG_ENTRIES_PATH, CHANGELOG_INCLUDE } from '../src/features/changelog/entries'
import { LandingIntro } from '../src/features/landing/LandingIntro'
import {
  CommanderIntro,
  COMMANDER_HEADING,
  COMMANDER_SOLO_LABEL,
  COMMANDER_SOLO_PATH,
} from '../src/features/landing/CommanderIntro'
import {
  PLAYTEST_ACCESS,
  PLAYTEST_HEADING,
  PLAYTEST_HELP,
  PLAYTEST_INTRO,
} from '../src/features/playtest/playtest-copy'
import { NotFoundPage } from '../src/features/not-found/NotFoundPage'
import {
  escapeHtml,
  pageMeta,
  PUBLIC_META,
  PUZZLE_HEAD_COMPLETE,
  ROUTE_META,
  renderHead,
  SITE_NAME,
  SITE_URL,
  type PageMeta,
} from '../src/app/seo'

export const STATIC_META: Record<string, PageMeta> = {
  ...PUBLIC_META,
  '/login': pageMeta('login'),
  '/play/game': pageMeta('game'),
  '/play/limited': pageMeta('limited'),
  '/decks': pageMeta('decks'),
}

const puzzleRoute = /^\/challenge\/(?<puzzle_id>[a-z0-9-]+)\/?$/
const oldPuzzleText = /^\/challenges\/([a-z0-9-]+)\.pzl$/
const PUZZLE_PREVIEW_TIMEOUT_MS = 250
const genericPuzzleHead = renderHead(pageMeta('browser-challenge'))
const puzzleHeadInclude =
  '<!--# if expr="$puzzle_id != random" -->' +
  '<!--# include virtual="/_puzzle-preview/$puzzle_id" set="puzzle_head" -->' +
  '<!--# endif -->' +
  `<!--# if expr="$puzzle_head = /${PUZZLE_HEAD_COMPLETE}/" --><!--# echo var="puzzle_head" encoding="none" --><!--# else -->${genericPuzzleHead}<!--# endif -->`

/** Initial HTML must describe a valid route before the app has loaded. */
export function initialPageMeta(pathname: string, development = false): PageMeta {
  const path =
    (pathname === '/index.html' ? '/' : pathname.replace(/\.html$/, '')).replace(/\/$/, '') || '/'
  if (Object.hasOwn(STATIC_META, path)) {
    return STATIC_META[path]!
  }
  if (/^\/play\/(friends|table|position)$/.test(path)) {
    return pageMeta('private')
  }
  if (/^\/(decks|match)\/[^/]+$/.test(path)) {
    return pageMeta('private')
  }
  if (puzzleRoute.test(path)) {
    return pageMeta('browser-challenge')
  }
  if (development && /^\/(dev|challenges)(\/|$)/.test(path)) {
    return pageMeta('private')
  }
  return pageMeta('not-found')
}

function htmlFile(path: string): string {
  return path === '/' ? 'index.html' : `${path.slice(1)}.html`
}

export function renderHtml(template: string, meta: PageMeta, head = renderHead(meta)): string {
  const path = meta.canonical ? new URL(meta.canonical).pathname : ''
  function introduction() {
    if (path === '/about') {
      return renderToStaticMarkup(createElement(AboutArticle))
    }
    if (path === '/playtest') {
      return `<h1>${PLAYTEST_HEADING}</h1><p>${PLAYTEST_INTRO}</p>
        <p>${PLAYTEST_HELP}</p><p>${PLAYTEST_ACCESS}</p>`
    }
    if (path === '/commander') {
      return `<h1>${COMMANDER_HEADING}</h1>${renderToStaticMarkup(createElement(CommanderIntro))}
        <p><a href="${COMMANDER_SOLO_PATH}">${COMMANDER_SOLO_LABEL}</a></p>`
    }
    if (path === '/') {
      return `<h1>Play Magic in your browser</h1>${renderToStaticMarkup(createElement(LandingIntro))}
        <p><a href="/play/game">Play a game</a></p>`
    }
    return `<h1>${escapeHtml(meta.title.replace(` | ${SITE_NAME}`, ''))}</h1>
      <p>${escapeHtml(meta.description)}</p>`
  }
  // Hidden when JavaScript runs (see index.html); React replaces it when the app mounts.
  const content =
    meta === pageMeta('not-found')
      ? renderToStaticMarkup(createElement(NotFoundPage))
      : path === '/changelog'
        ? renderToStaticMarkup(
            createElement(ChangelogPage, {
              entries: CHANGELOG_INCLUDE,
              className: 'public-static',
            }),
          )
        : `<div class="public-theme public-static"><main class="public-static-content">
    ${introduction()}
    <nav aria-label="Site navigation"><a href="/">Home</a> · <a href="/changelog">Changelog</a> · <a href="/about">About</a> · <a href="/privacy">Privacy</a> · <a href="/login">Sign in</a></nav>
    <noscript><p>Forge Web needs JavaScript to play.</p></noscript>
  </main></div>`
  return template
    .replace(
      /<!-- seo:head -->[\s\S]*?<!-- \/seo:head -->/,
      `<!-- seo:head -->\n    ${head}\n    <!-- /seo:head -->`,
    )
    .replace(
      /<!-- seo:content -->[\s\S]*?<!-- \/seo:content -->/,
      `<!-- seo:content -->${content}<!-- /seo:content -->`,
    )
}

export function sitemap(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${Object.values(
    PUBLIC_META,
  )
    .map((meta) => `  <url><loc>${escapeHtml(meta.canonical!)}</loc></url>`)
    .join('\n')}\n</urlset>\n`
}

/** Include inside the static edge's server block. No blanket SPA fallback. */
export function nginxRoutes(): string {
  const pages = Object.keys(STATIC_META)
    .map((path) => {
      const file = htmlFile(path)
      return [
        path === '/changelog'
          ? `location = ${path} { ssi on; ssi_silent_errors on; try_files /${file} =404; }`
          : `location = ${path} { try_files /${file} =404; }`,
        `location = /${file} { return 308 ${path}$is_args$args; }`,
        ...(path === '/' ? [] : [`location = ${path}/ { return 308 ${path}$is_args$args; }`]),
      ].join('\n')
    })
    .join('\n')
  return `absolute_redirect off;
# Generated by the Vite SEO build.
${pages}
# Watch pages are gone; search engines still hold their addresses.
location ~ ^/watch(/|$) { return 308 /; }
# The roadmap is gone; old links lead to the changelog.
location ~ ^/roadmap(?:/?|\\.html)$ { return 308 /changelog$is_args$args; }
location ~ ^/play/(friends|table|position)/?$ { try_files /private.html =404; }
location ~ ^/(decks|match)/[^/]+/?$ { try_files /private.html =404; }
location ~ ${puzzleRoute.source} {
    ssi on;
    ssi_silent_errors on;
    etag off;
    if_modified_since off;
    add_header Cache-Control "no-store" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    try_files /challenge.html =404;
}
location ~ ^/_puzzle-preview/(?<preview_id>[a-z0-9-]+)$ {
    internal;
    subrequest_output_buffer_size 8k;
    resolver_timeout ${PUZZLE_PREVIEW_TIMEOUT_MS}ms;
    proxy_connect_timeout ${PUZZLE_PREVIEW_TIMEOUT_MS}ms;
    proxy_read_timeout ${PUZZLE_PREVIEW_TIMEOUT_MS}ms;
    proxy_pass_request_headers off;
    proxy_pass http://$forge_server:8080/api/puzzles/$preview_id/preview;
}
# Older pages still request the original static fixture address.
location ~ ${oldPuzzleText.source} { return 307 /api/puzzles/$1; }
# The release-notes job replaces this file after each release, outside the build.
location = ${CHANGELOG_ENTRIES_PATH} { internal; alias /usr/share/nginx/content${CHANGELOG_ENTRIES_PATH}; }
location = /private.html { internal; }
location = /challenge.html { internal; }
location = /404.html { internal; }
location = /seo-routes.conf { return 404; }
error_page 404 /404.html;
location / { try_files $uri =404; }
`
}

export function seo(): Plugin {
  return {
    name: 'forge-web-seo',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        const path =
          new URL(context.originalUrl ?? '/', SITE_URL).pathname.replace(/\/$/, '') || '/'
        return renderHtml(html, initialPageMeta(path, Boolean(context.server)))
      },
    },
    generateBundle(_options, bundle) {
      const index = bundle['index.html']
      if (index?.type !== 'asset') {
        throw new Error('SEO build requires index.html')
      }
      const template = String(index.source)
      for (const [path, meta] of Object.entries(STATIC_META)) {
        if (path === '/') {
          continue
        }
        this.emitFile({
          type: 'asset',
          fileName: htmlFile(path),
          source: renderHtml(template, meta),
        })
      }
      for (const [fileName, meta] of [
        ['private.html', ROUTE_META['private']!],
        ['challenge.html', pageMeta('browser-challenge')],
        ['404.html', pageMeta('not-found')],
      ] as const) {
        const head = fileName === 'challenge.html' ? puzzleHeadInclude : undefined
        this.emitFile({ type: 'asset', fileName, source: renderHtml(template, meta, head) })
      }
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap() })
      this.emitFile({ type: 'asset', fileName: 'seo-routes.conf', source: nginxRoutes() })
    },
    configurePreviewServer(server) {
      const dir = resolve(server.config.root, server.config.build.outDir)
      const api = server.config.preview.proxy?.['/api']
      const backend = typeof api === 'string' ? api : api?.target
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return next()
        }
        const url = new URL(req.url ?? '/', SITE_URL)
        const path = url.pathname
        if (path === '/api' || path.startsWith('/api/') || path === '/gre') {
          return next()
        }
        if (/^\/watch(\/|$)/.test(path)) {
          res.writeHead(308, { Location: '/' }).end()
          return
        }
        if (/^\/roadmap(?:\/?|\.html)$/.test(path)) {
          res.writeHead(308, { Location: '/changelog' + url.search }).end()
          return
        }
        const oldPuzzle = oldPuzzleText.exec(path)?.[1]
        if (oldPuzzle) {
          res.writeHead(307, { Location: `/api/puzzles/${oldPuzzle}` }).end()
          return
        }
        const canonicalPath = path.endsWith('.html')
          ? path === '/index.html'
            ? '/'
            : path.slice(0, -5)
          : path.replace(/\/$/, '') || '/'
        if (Object.hasOwn(STATIC_META, canonicalPath) && canonicalPath !== path) {
          res.writeHead(308, { Location: canonicalPath + url.search }).end()
          return
        }
        const puzzleId = puzzleRoute.exec(path)?.groups?.['puzzle_id']
        const isPrivate =
          /^\/play\/(friends|table|position)\/?$/.test(path) ||
          /^\/(decks|match)\/[^/]+\/?$/.test(path)
        const file = Object.hasOwn(STATIC_META, path)
          ? htmlFile(path)
          : isPrivate
            ? 'private.html'
            : puzzleId
              ? 'challenge.html'
              : null
        // Existing assets pass through; unknown URLs never reach Vite's SPA fallback.
        if (
          !file &&
          !['/private.html', '/challenge.html', '/404.html', '/seo-routes.conf'].includes(path)
        ) {
          try {
            const asset = resolve(dir, `.${decodeURIComponent(path)}`)
            if (
              asset.startsWith(`${dir}/`) &&
              statSync(asset, { throwIfNoEntry: false })?.isFile()
            ) {
              if (path.startsWith('/browser-engine/') && url.searchParams.has('v')) {
                res.setHeader('Cache-Control', 'private, max-age=300')
              }
              return next()
            }
          } catch {
            /* Malformed paths receive the same 404 as missing assets. */
          }
        }
        res.statusCode = file ? 200 : 404
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        const html = readFileSync(resolve(dir, file ?? '404.html'), 'utf8')
        if (puzzleId) {
          res.setHeader('Cache-Control', 'no-store')
          if (req.method === 'HEAD') {
            res.end()
          } else {
            void fetchPuzzleHead(puzzleId, backend).then((head) =>
              res.end(html.replace(puzzleHeadInclude, () => head)),
            )
          }
          return
        }
        // Stands in for the edge's server-side include; without the file the fallback shows.
        const entries = path === '/changelog' && process.env['CHANGELOG_ENTRIES']
        res.end(
          req.method === 'HEAD'
            ? undefined
            : entries
              ? html.replace(CHANGELOG_INCLUDE, () => readFileSync(entries, 'utf8'))
              : html,
        )
      })
    },
  }
}

async function fetchPuzzleHead(id: string, backend: unknown): Promise<string> {
  if (id !== 'random' && typeof backend === 'string') {
    try {
      const response = await fetch(new URL(`/api/puzzles/${id}/preview`, backend), {
        redirect: 'error',
        signal: AbortSignal.timeout(PUZZLE_PREVIEW_TIMEOUT_MS),
      })
      if (response.ok) {
        const head = await response.text()
        if (head.endsWith(PUZZLE_HEAD_COMPLETE)) {
          return head
        }
      }
    } catch {
      // The static shell remains available when the product server cannot answer.
    }
  }
  return genericPuzzleHead
}
