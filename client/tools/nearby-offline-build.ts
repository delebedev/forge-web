import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

const PUBLIC_SHELL_FILES = [
  '/favicon.ico',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-512.svg',
  '/forge.svg',
  '/manifest.webmanifest',
]

/** The build lists public shell files. A browser downloads them only when its player asks. */
export function nearbyOfflineBuild(): Plugin {
  return {
    name: 'forge-web-nearby-offline',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const index = bundle['index.html']
      if (index?.type !== 'asset') {
        throw new Error('Nearby offline build requires index.html')
      }
      // A deferred third-party script can hold up the app when a Wi-Fi network has no internet.
      const source = String(index.source)
        .replace('<html ', '<html data-nearby-shell ')
        .replace(
          /<script\b[^>]*\bsrc="(?:https:\/\/a\.forgeweb\.app\/|\/analytics-filter\.js)[^"]*"[^>]*><\/script>/g,
          '',
        )
      const hash = createHash('sha256').update(source).digest('hex').slice(0, 16)
      const shell = `assets/nearby-shell-${hash}.html`
      const assets = Object.keys(bundle)
        // Save executable chunks, styles and web fonts. Artwork and legacy font formats
        // cost more than the rest of the shell and aren't needed to run a table.
        .filter((path) => /^assets\/[^/]+\.(?:js|css|woff2?)$/.test(path))
        .sort()
        .map((path) => `/${path}`)
      this.emitFile({ type: 'asset', fileName: shell, source })
      this.emitFile({
        type: 'asset',
        fileName: 'nearby-offline-worker.js',
        source: readFileSync(new URL('./nearby-offline-worker.js', import.meta.url)),
      })
      this.emitFile({
        type: 'asset',
        fileName: 'nearby-offline.json',
        source: JSON.stringify({
          shell: `/${shell}`,
          assets: [...PUBLIC_SHELL_FILES, ...assets],
        }),
      })
    },
  }
}
