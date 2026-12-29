import { firstDeviceSession } from '../device-id'
import { analyticsTraffic, productionAudience, type TrafficPage } from './analytics'
import { isPrivateTablePath, privateDocument } from './private-path'

const SAMPLE_KEY = 'forgeweb:replay:sampled'
const RECORDER_ID = 'forgeweb-session-recorder'
const RECORDER_SRC = 'https://a.forgeweb.app/recorder.js?v=3.3.1'
const WEBSITE_ID = '6848b600-243c-4cda-aca4-efdd3ea9ec1e'

let requested = false

export function sampledForReplay(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  random = Math.random,
): boolean {
  try {
    const stored = storage.getItem(SAMPLE_KEY)
    if (stored != null) {
      return stored === 'true'
    }
    const sampled = random() < 0.1
    storage.setItem(SAMPLE_KEY, String(sampled))
    return sampled
  } catch {
    return false
  }
}

/**
 * Records a new browser's first session in full and a stable 10% sample of every other session,
 * signed in or not, outside previews, development routes and operator smoke.
 */
export function shouldLoadSessionReplay(input: {
  production: boolean
  hostname: string
  pathname: string
  smoke: boolean
  firstDeviceSession: boolean
  sampled: boolean
}): boolean {
  if (
    !productionAudience(input) ||
    isPrivateTablePath(input.pathname) ||
    input.pathname === '/dev' ||
    input.pathname.startsWith('/dev/')
  ) {
    return false
  }
  return input.firstDeviceSession || input.sampled
}

export function appendSessionReplayScript(target: Document): boolean {
  if (
    target.getElementById(RECORDER_ID) ||
    target.querySelector(`script[src^="${RECORDER_SRC.split('?')[0]}"]`)
  ) {
    return false
  }
  const script = target.createElement('script')
  script.id = RECORDER_ID
  script.defer = true
  script.src = RECORDER_SRC
  script.dataset['websiteId'] = WEBSITE_ID
  target.head.append(script)
  return true
}

type ReplayPage = TrafficPage & { location: Pick<Location, 'href' | 'hostname' | 'pathname'> }

/** The page facts the policy reads; null when session storage is unavailable. */
export function sessionReplayInputs(
  page?: ReplayPage,
): Omit<Parameters<typeof shouldLoadSessionReplay>[0], 'production'> | null {
  let current: ReplayPage
  try {
    current = page ?? window
    void current.sessionStorage
  } catch {
    return null
  }
  return {
    hostname: current.location.hostname,
    pathname: current.location.pathname,
    smoke: analyticsTraffic(current) === 'smoke',
    firstDeviceSession: firstDeviceSession(current.sessionStorage),
    sampled: sampledForReplay(current.sessionStorage),
  }
}

/** Loads the recorder once per page as soon as the page is eligible; navigation asks again. */
export function considerSessionReplay(): void {
  if (
    privateDocument ||
    requested ||
    typeof window === 'undefined' ||
    typeof document === 'undefined'
  ) {
    return
  }
  if (!window.location) {
    return
  }
  const inputs = sessionReplayInputs()
  if (
    inputs === null ||
    !shouldLoadSessionReplay({ production: import.meta.env.PROD, ...inputs })
  ) {
    return
  }
  appendSessionReplayScript(document)
  requested = true
}

export function initSessionReplay(): void {
  considerSessionReplay()
}
