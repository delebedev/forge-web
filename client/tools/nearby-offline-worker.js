/* global caches, self */

const CACHE_NAME = 'forge-nearby-offline-v1'
const KIT_PREFIX = CACHE_NAME + '-'
const POINTER = '/nearby-offline-current'
const SHELL_MANIFEST = '/nearby-offline.json'
const ENGINE_MANIFEST = '/browser-engine/release.json'
const PUBLIC_SHELL =
  /^\/(favicon\.ico|icon-(192|512)\.png|icon-512\.svg|forge\.svg|manifest\.webmanifest)$/
const BUILD_ASSET = /^\/assets\/[a-zA-Z0-9_.-]+$/
const ENGINE_OBJECT = /^\/browser-engine\/objects\/[a-f0-9]{64}\/[a-zA-Z0-9_.-]+$/
const NEARBY_NAVIGATION = /^(\/|\/play\/(game|friends|table)\/?)$/
const CARD_INDEX = 'catalog/card-index.json.br'
const DOWNLOAD_TIMEOUT_MS = 120_000
const CONCURRENT_DOWNLOADS = 4
const NETWORK_TIMEOUT_MS = 5000

let preparing

async function currentKit() {
  const stored = await caches.match(POINTER, { cacheName: CACHE_NAME })
  return stored ? stored.json() : null
}

async function currentFile(path) {
  const kit = await currentKit()
  const file = path ?? kit?.shell
  return kit && file ? caches.match(file, { cacheName: kit.cache }) : undefined
}

async function kitStatus(checkLive) {
  const kit = await currentKit()
  if (!kit || !(await caches.has(kit.cache))) {
    return 'unprepared'
  }
  const cache = await caches.open(kit.cache)
  const paths = new Set((await cache.keys()).map(({ url }) => new URL(url).pathname))
  if (!kit.files.every((path) => paths.has(path))) {
    return 'unprepared'
  }
  if (checkLive) {
    const saved = await (await cache.match(ENGINE_MANIFEST))?.json()
    const signal = AbortSignal.timeout(NETWORK_TIMEOUT_MS)
    const latest = (path) =>
      publicFile(path, signal)
        .then((response) => response.json())
        .catch(() => null)
    const [release, manifest] = await Promise.all([latest(ENGINE_MANIFEST), latest(SHELL_MANIFEST)])
    if (
      (typeof release?.releaseId === 'string' && release.releaseId !== saved?.releaseId) ||
      (BUILD_ASSET.test(manifest?.shell ?? '') && manifest.shell !== kit.shell)
    ) {
      return 'refresh-needed'
    }
  }
  return 'ready'
}

async function publicFile(path, signal, immutable = false) {
  const response = await fetch(path, {
    credentials: 'omit',
    redirect: 'error',
    cache: immutable ? 'default' : 'no-store',
    signal,
  })
  if (response.status !== 200) {
    throw new Error('Offline download failed')
  }
  if (path.endsWith('.br') && response.headers.get('Content-Encoding') !== 'br') {
    throw new Error('Offline engine file has the wrong encoding')
  }
  return response
}

function engineFiles(release) {
  const wasm = release.schemaVersion === 2 && release.runtimes?.wasm
  if (!wasm?.worker || !Array.isArray(wasm.startupAssets) || !wasm.startupAssets.length) {
    throw new Error('Offline engine manifest has no startup set')
  }
  const byPath = new Map(release.assets.map(({ path, url }) => [path, url]))
  return [...new Set([wasm.worker, ...wasm.startupAssets, CARD_INDEX])].map((path) => {
    const url = byPath.get(path)
    if (!ENGINE_OBJECT.test(url ?? '')) {
      throw new Error('Offline engine file has no release object')
    }
    return url
  })
}

async function prepare() {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
  const [manifest, engine] = await Promise.all([
    publicFile(SHELL_MANIFEST, signal).then((response) => response.json()),
    publicFile(ENGINE_MANIFEST, signal),
  ])
  const objects = engineFiles(await engine.clone().json())
  const { shell, assets } = manifest
  if (
    !BUILD_ASSET.test(shell) ||
    !Array.isArray(assets) ||
    !assets.every((path) => BUILD_ASSET.test(path) || PUBLIC_SHELL.test(path))
  ) {
    throw new Error('Offline shell manifest is invalid')
  }

  const files = [...new Set([shell, ...assets, ...objects])]
  const name = KIT_PREFIX + crypto.randomUUID()
  const kit = await caches.open(name)
  try {
    const pending = files.values()
    const download = async () => {
      for (const path of pending) {
        const response = await publicFile(
          path,
          signal,
          BUILD_ASSET.test(path) || ENGINE_OBJECT.test(path),
        )
        await kit.put(path, response)
      }
    }
    const downloaded = await Promise.allSettled(
      Array.from({ length: CONCURRENT_DOWNLOADS }, download),
    )
    if (downloaded.some(({ status }) => status === 'rejected')) {
      throw new Error('Offline files are incomplete')
    }
    await kit.put(ENGINE_MANIFEST, engine)
    const metadata = await caches.open(CACHE_NAME)
    await metadata.put(
      POINTER,
      Response.json({ cache: name, shell, files: [...files, ENGINE_MANIFEST] }),
    )
  } catch (error) {
    await caches.delete(name)
    throw error
  }
  // The last complete kit stays usable until its replacement has committed.
  try {
    await Promise.all(
      (await caches.keys())
        .filter((key) => key !== name && key.startsWith(KIT_PREFIX))
        .map((key) => caches.delete(key)),
    )
  } catch {
    // The complete kit can still be used after a cleanup failure.
  }
}

async function networkFirst(request, path) {
  let response
  let failure
  try {
    // A phone may still have Wi-Fi while the router has no uplink.
    const live = await fetch(request, { signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) })
    if (live.status >= 502 && live.status <= 504) {
      response = live
    } else if (!live.body) {
      return live
    } else {
      // Headers can arrive before the connection stalls. Read these small responses while the
      // fallback can still catch a timeout. The browser already decoded the fetched body.
      const body = await live.arrayBuffer()
      const headers = new Headers(live.headers)
      headers.delete('Content-Encoding')
      headers.delete('Content-Length')
      return new Response(body, { status: live.status, statusText: live.statusText, headers })
    }
  } catch (error) {
    failure = error
  }
  const offline = await currentFile(path).catch(() => undefined)
  if (offline || response) {
    return offline ?? response
  }
  throw failure
}

async function cacheFirst(request, path) {
  return (await currentFile(path).catch(() => undefined)) ?? fetch(request)
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (
    url.origin !== self.location.origin ||
    request.method !== 'GET' ||
    request.headers.has('Range')
  ) {
    return
  }
  const path = url.pathname
  // An integrity retry must go past both the HTTP cache and the prepared offline kit.
  if (request.cache === 'reload' && ENGINE_OBJECT.test(path)) {
    return
  }
  if (request.mode === 'navigate') {
    if (NEARBY_NAVIGATION.test(path)) {
      event.respondWith(networkFirst(request))
    }
  } else if (path === ENGINE_MANIFEST || PUBLIC_SHELL.test(path)) {
    event.respondWith(networkFirst(request, path))
  } else if (BUILD_ASSET.test(path) || ENGINE_OBJECT.test(path)) {
    event.respondWith(cacheFirst(request, path))
  }
})

self.addEventListener('message', (event) => {
  const action = event.data?.forgeNearby
  const port = event.ports[0]
  if (!port || (action !== 'prepare' && action !== 'status')) {
    return
  }
  if (action === 'prepare') {
    preparing ??= prepare().finally(() => {
      preparing = undefined
    })
  }
  event.waitUntil(
    Promise.resolve(action === 'prepare' ? preparing : undefined)
      .then(() => kitStatus(action === 'status'))
      .then(
        (status) => port.postMessage(status),
        () => port.postMessage('error'),
      ),
  )
})
