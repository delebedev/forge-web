const WORKER_PATH = '/nearby-offline-worker.js'
const SCOPE = '/'
const START_TIMEOUT_MS = 10_000
const PREPARE_TIMEOUT_MS = 125_000

export type NearbyOfflineStatus = 'unprepared' | 'ready' | 'refresh-needed' | 'unavailable'

type OfflineWorkers = Pick<ServiceWorkerContainer, 'getRegistration' | 'ready' | 'register'>

export function nearbyOfflineSupported(): boolean {
  return Boolean(
    import.meta.env?.PROD &&
    globalThis.isSecureContext &&
    globalThis.navigator?.serviceWorker &&
    globalThis.caches,
  )
}

function isNearbyWorker(worker: ServiceWorker | null, scope: string): worker is ServiceWorker {
  return worker?.scriptURL === new URL(WORKER_PATH, scope).href
}

function waitForWorker(serviceWorkers: OfflineWorkers): Promise<ServiceWorkerRegistration> {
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
): Promise<Exclude<NearbyOfflineStatus, 'unavailable'>> {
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
      if (data === 'ready' || data === 'unprepared' || data === 'refresh-needed') {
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

function availableWorkers(): OfflineWorkers | undefined {
  return nearbyOfflineSupported() ? navigator.serviceWorker : undefined
}

/** A read never installs a worker or downloads the offline files. */
export async function nearbyOfflineStatus(
  workers: OfflineWorkers | undefined = availableWorkers(),
): Promise<NearbyOfflineStatus> {
  if (!workers) {
    return 'unavailable'
  }
  try {
    const registration = await workers.getRegistration(SCOPE)
    if (!registration?.active) {
      return 'unprepared'
    }
    return isNearbyWorker(registration.active, registration.scope)
      ? await askWorker(registration.active, 'status')
      : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/** Call on the player's explicit request, while online. */
export async function prepareNearbyOffline(
  workers: OfflineWorkers | undefined = availableWorkers(),
): Promise<void> {
  if (!workers) {
    throw new Error('Forge Nearby offline is unavailable in this browser')
  }
  const existing = await workers.getRegistration(SCOPE)
  const worker = existing?.active ?? existing?.installing ?? existing?.waiting ?? null
  if (existing && worker && !isNearbyWorker(worker, existing.scope)) {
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
    !isNearbyWorker(registration.active, registration.scope) ||
    (await askWorker(registration.active, 'prepare')) !== 'ready'
  ) {
    throw new Error('Forge Nearby offline is not ready')
  }
}
