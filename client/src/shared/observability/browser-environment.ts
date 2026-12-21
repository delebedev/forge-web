/** The browser and OS an event came from; every error report and analytics event carries it. */
export type BrowserEnvironment = {
  browser_family: string
  /** Major version only, e.g. `18`. */
  browser_version: string
  os_family: string
  /** At most major.minor, e.g. `17.4`. */
  os_version: string
}

const BROWSERS = [
  ['Edge', /Edg(?:A|iOS)?\/(\d+)/],
  ['Opera', /OPR\/(\d+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
  ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
  ['Safari', /Version\/(\d+).*Safari/],
] as const

const SYSTEMS = [
  ['Android', /Android (\d+(?:\.\d+)?)/],
  ['iOS', /(?:CPU(?: iPhone)? OS|iPhone OS) (\d+(?:_\d+)?)/],
  ['macOS', /Mac OS X (\d+(?:[._]\d+)?)/],
  ['Windows', /Windows NT (\d+(?:\.\d+)?)/],
  ['ChromeOS', /CrOS \w+ (\d+(?:\.\d+)?)/],
  ['Linux', /Linux/],
] as const

/**
 * Browser and OS family with a short version, parsed from a user agent. Only these four bounded
 * fields leave the page; the full user agent stays local.
 */
export function browserEnvironment(
  userAgent: string = globalThis.navigator?.userAgent ?? '',
): BrowserEnvironment {
  const browser = BROWSERS.find(([, pattern]) => pattern.test(userAgent))
  const system = SYSTEMS.find(([, pattern]) => pattern.test(userAgent))
  return {
    browser_family: browser?.[0] ?? 'unknown',
    browser_version: browser?.[1].exec(userAgent)?.[1]?.slice(0, 8) ?? 'unknown',
    os_family: system?.[0] ?? 'unknown',
    os_version: system?.[1].exec(userAgent)?.[1]?.replace('_', '.').slice(0, 16) ?? 'unknown',
  }
}
