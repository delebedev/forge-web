import react from '@vitejs/plugin-react'
import { cssModuleTypes } from './client/tools/css-module-types'
import { boardReview } from './client/tools/board-review'
import { seo } from './client/tools/seo'
import { nearbyOfflineBuild } from './client/tools/nearby-offline-build'
import { defineConfig, type Connect, type Plugin } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import { execSync } from 'node:child_process'
import { createReadStream, existsSync } from 'node:fs'

function gitSha(): string {
  const raw =
    process.env['GIT_SHA'] ??
    (() => {
      try {
        return execSync('git rev-parse HEAD', { encoding: 'utf-8' }).trim()
      } catch {
        return 'dev'
      }
    })()
  return raw.slice(0, 7)
}

/**
 * Writes the build's revision to `/version.json`, the file an open tab reads to learn that the
 * site moved to a newer release (client/src/shared/release/live-release.ts).
 */
function releaseVersion(): Plugin {
  const source = JSON.stringify({ revision: gitSha() })
  return {
    name: 'forge-web-release-version',
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        res.end(source)
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source })
    },
  }
}

const webUrl = process.env['LEYLINE_WEBDOOR_URL'] ?? 'http://127.0.0.1:8080'
const allowedHosts =
  process.env['VITE_ALLOWED_HOSTS']
    ?.split(',')
    .map((host) => host.trim())
    .filter(Boolean) ?? []

/** Serves Leyline puzzle fixtures to the development challenge pages. */
function devPuzzles(): Plugin {
  return {
    name: 'forge-web-dev-puzzles',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/dev/puzzles', (req, res, next) => {
        const name = (req.url ?? '').replace(/^\//, '').split('?')[0] ?? ''
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.pzl$/.test(name)) {
          return next()
        }
        const file = fileURLToPath(new URL(`./leyline/data/puzzles/${name}`, import.meta.url))
        if (!existsSync(file)) {
          return next()
        }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        createReadStream(file).pipe(res)
      })
    },
  }
}

/**
 * Serves the brotli-encoded release objects as the edge does (docs/examples/nginx.conf): encoded as
 * stored, with `Content-Encoding: br` and their content's type.
 */
function brotliReleaseObjects(): Plugin {
  const headers: Connect.NextHandleFunction = (req, res, next) => {
    const path = (req.url ?? '').split('?')[0] ?? ''
    if (/^\/browser-engine\/objects\/.+\.br$/.test(path)) {
      res.setHeader('Content-Encoding', 'br')
      res.setHeader('Vary', 'Accept-Encoding')
      res.setHeader(
        'Content-Type',
        path.endsWith('.wasm.br')
          ? 'application/wasm'
          : path.endsWith('.json.br')
            ? 'application/json'
            : 'application/octet-stream',
      )
    }
    next()
  }
  return {
    name: 'forge-web-brotli-release-objects',
    configureServer: (server) => void server.middlewares.use(headers),
    configurePreviewServer(server) {
      server.middlewares.use(headers)
      // Only built assets and content-addressed engine objects survive a new build.
      server.middlewares.use((req, res, next) => {
        if (/^\/(assets|browser-engine\/objects)\//.test(req.url ?? '')) {
          res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
        }
        next()
      })
    },
  }
}

export default defineConfig({
  root: fileURLToPath(new URL('./client', import.meta.url)),
  publicDir: fileURLToPath(new URL('./client/public', import.meta.url)),
  envDir: import.meta.dirname,
  define: {
    __GIT_SHA__: JSON.stringify(gitSha()),
  },
  plugins: [
    react(),
    cssModuleTypes(),
    boardReview(),
    devPuzzles(),
    brotliReleaseObjects(),
    releaseVersion(),
    seo(),
    nearbyOfflineBuild(),
  ],
  resolve: {
    alias: {
      '@app': fileURLToPath(new URL('./client/src/app', import.meta.url)),
      '@engine': fileURLToPath(new URL('./client/src/engine', import.meta.url)),
      '@features': fileURLToPath(new URL('./client/src/features', import.meta.url)),
      '@shell': fileURLToPath(new URL('./client/src/shell', import.meta.url)),
      '@shared': fileURLToPath(new URL('./client/src/shared', import.meta.url)),
      '@contract': fileURLToPath(new URL('./server/contract', import.meta.url)),
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    sourcemap: process.env['FORGE_WEB_PRIVATE_SOURCEMAPS'] === 'true' ? 'hidden' : false,
    // Chunk splitting for better caching
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react')) {
            return 'react'
          }
          if (id.includes('node_modules/zod')) {
            return 'validation'
          }
          return undefined
        },
      },
    },
    // Enable CSS code splitting
    cssCodeSplit: true,
    // Target modern browsers for smaller bundles
    target: 'es2020',
    // Minification
    minify: 'esbuild',
  },
  // A late dependency discovery reloads the page and interrupts the local
  // game that first opens a player marker or mana tooltip.
  optimizeDeps: { include: ['@base-ui/react/popover', '@base-ui/react/tooltip', 'three'] },
  server: {
    allowedHosts,
    proxy: {
      '/api': {
        target: webUrl,
        ws: true,
      },
    },
  },
})
