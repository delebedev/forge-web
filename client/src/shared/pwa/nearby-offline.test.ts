import { expect, mock, test } from 'bun:test'
import { prepareNearbyOffline } from './nearby-offline'

const SCOPE = 'https://forge.example.test/'
const SCRIPT = SCOPE + 'nearby-offline-worker.js'

function setup(reply: string, scriptURL: string, installed = false) {
  const postMessage = mock((_message: unknown, [port]: MessagePort[]) => {
    port!.postMessage(reply)
    port!.close()
  })
  const registration = {
    scope: SCOPE,
    active: { postMessage, scriptURL },
  } as unknown as ServiceWorkerRegistration
  const serviceWorkers = {
    getRegistration: mock(async () => (installed ? registration : undefined)),
    register: mock(async () => registration),
    ready: Promise.resolve(registration),
  }
  return { serviceWorkers, postMessage }
}

test('registers the offline worker on request and waits for the kit to be ready', async () => {
  const { serviceWorkers, postMessage } = setup('ready', SCRIPT)
  await prepareNearbyOffline(serviceWorkers)
  expect(serviceWorkers.getRegistration).toHaveBeenCalledWith('/')
  expect(serviceWorkers.register).toHaveBeenCalledWith('/nearby-offline-worker.js', {
    scope: '/',
    updateViaCache: 'none',
  })
  expect(postMessage).toHaveBeenCalledWith({ forgeNearby: 'prepare' }, [expect.any(MessagePort)])
})

test('leaves an existing foreign worker alone', async () => {
  const { serviceWorkers, postMessage } = setup('ready', SCOPE + 'other-worker.js', true)
  expect(
    await prepareNearbyOffline(serviceWorkers).catch((error: Error) => error.message),
  ).toContain('Another worker')
  expect(serviceWorkers.register).not.toHaveBeenCalled()
  expect(postMessage).not.toHaveBeenCalled()
})

test('reports an error when the installed worker cannot finish the preparation', async () => {
  const { serviceWorkers, postMessage } = setup('error', SCRIPT, true)
  expect(
    await prepareNearbyOffline(serviceWorkers).catch((error: Error) => error.message),
  ).toContain('could not save')
  expect(serviceWorkers.register).not.toHaveBeenCalled()
  expect(postMessage).toHaveBeenCalledTimes(1)
})
