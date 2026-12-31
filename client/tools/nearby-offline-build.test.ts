import { expect, test } from 'bun:test'
import { nearbyOfflineBuild } from './nearby-offline-build'

test('emits the offline worker and a shell with built executable assets, styles and fonts', () => {
  const generate = nearbyOfflineBuild().generateBundle
  if (typeof generate !== 'function') {
    throw new Error('Expected the offline build to generate a bundle')
  }
  const html =
    '<html lang="en">' +
    '<script defer src="/analytics-filter.js?v=17"></script>' +
    '<script defer src="https://a.forgeweb.app/script.js?v=3"></script>' +
    '<script type="module" src="/assets/app-123.js"></script>'
  const files = new Map<string, string>()
  const emitFile = (file: { fileName: string; source: string | Uint8Array }) =>
    files.set(file.fileName, String(file.source))
  const bundle = {
    'index.html': { type: 'asset', source: html },
    'assets/app-123.js': { type: 'chunk' },
    'assets/game-123.js': { type: 'chunk' },
    'assets/app-123.css': { type: 'asset' },
    'assets/font-123.woff2': { type: 'asset' },
    'assets/app-123.js.map': { type: 'asset' },
    'assets/card-art-123.png': { type: 'asset' },
  }

  generate.call(
    { emitFile } as unknown as ThisParameterType<typeof generate>,
    {} as Parameters<typeof generate>[0],
    bundle as unknown as Parameters<typeof generate>[1],
    false,
  )

  expect(files.get('nearby-offline-worker.js')).toContain("self.addEventListener('fetch'")
  const manifest = JSON.parse(files.get('nearby-offline.json')!) as {
    shell: string
    assets: string[]
  }
  expect(manifest.assets.filter((path) => path.startsWith('/assets/'))).toEqual([
    '/assets/app-123.css',
    '/assets/app-123.js',
    '/assets/font-123.woff2',
    '/assets/game-123.js',
  ])
  expect(manifest.assets).toContain('/manifest.webmanifest')
  const shell = files.get(manifest.shell.slice(1))
  expect(shell).toContain('<script type="module" src="/assets/app-123.js"></script>')
  expect(shell).toContain('data-nearby-shell')
  expect(shell).not.toContain('analytics-filter.js')
  expect(shell).not.toContain('a.forgeweb.app')
})
