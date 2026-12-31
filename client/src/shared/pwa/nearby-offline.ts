const WORKER_PATH = '/nearby-offline-worker.js'
const SCOPE = '/'
const START_TIMEOUT_MS = 10_000
const PREPARE_TIMEOUT_MS = 125_000

export type NearbyOfflineStatus = 'unprepared' | 'ready' | 'unavailable'

export function nearbyOfflineSupported(): boolean {
  return Boolean(
    import.meta.env?.PROD &&
    globalThis.isSecureContext &&
    globalThis.navigator?.serviceWorker &&
    globalThis.caches,
  )
}

function isNearbyWorker(worker: ServiceWorker | null): worker is ServiceWorker {
  return worker?.scriptURL === new URL(WORKER_PATH, location.origin).href
}

function waitForWorker(serviceWorkers: ServiceWorkerContainer): Promise<ServiceWorkerRegistration> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('The Forge Nearby worker did not start')),
      START_TIMEOUT_MS,
    )
    void serviceWorkers.ready.then(resolve).finally(() => clearTimeout(timer))
  })
}

function askWorker(
  worker: ServiceWorker,
  action: 'prepare' | 'status',
): Promise<'ready' | 'unprepared'> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel()
    const timeout = action === 'prepare' ? PREPARE_TIMEOUT_MS : START_TIMEOUT_MS
    const timer = setTimeout(() => {
      channel.port1.close()
      reject(new Error('The Forge Nearby worker did not answer'))
    }, timeout)
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timer)
      channel.port1.close()
      if (data === 'ready' || data === 'unprepared') {
        resolve(data)
      } else {
        reject(new Error('Forge Nearby could not save its offline files'))
      }
    }
    try {
      worker.postMessage({ forgeNearby: action }, [channel.port2])
    } catch (error) {
      clearTimeout(timer)
      channel.port1.close()
      channel.port2.close()
      reject(error)
    }
  })
}

/** A read never installs a worker or downloads the offline files. */
export async function nearbyOfflineStatus(): Promise<NearbyOfflineStatus> {
  if (!nearbyOfflineSupported()) {
    return 'unavailable'
  }
  try {
    const registration = await navigator.serviceWorker.getRegistration(SCOPE)
    const active = registration?.active ?? null
    if (!active) {
      return 'unprepared'
    }
    return isNearbyWorker(active) ? await askWorker(active, 'status') : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/** Call on the player's explicit request, while online. */
export async function prepareNearbyOffline(): Promise<void> {
  if (!nearbyOfflineSupported()) {
    throw new Error('Forge Nearby offline is unavailable in this browser')
  }
  const workers = navigator.serviceWorker
  const existing = await workers.getRegistration(SCOPE)
  const worker = existing?.active ?? existing?.installing ?? existing?.waiting ?? null
  if (worker && !isNearbyWorker(worker)) {
    throw new Error('Another worker is already installed here')
  }
  if (!existing) {
    await workers.register(WORKER_PATH, {
      scope: SCOPE,
      updateViaCache: 'none',
    })
  }
  const registration = await waitForWorker(workers)
  if (
    !isNearbyWorker(registration.active) ||
    (await askWorker(registration.active, 'prepare')) !== 'ready'
  ) {
    throw new Error('Forge Nearby offline is not ready')
  }
}
