declare const __GIT_SHA__: string

interface Window {
  /** Set by `public/analytics-filter.js`: the route pattern analytics reports for a pathname. */
  forgeWebAnalyticsPath?: (pathname: string) => string
  /** Set when the page opened on `/` and moved to Play before the analytics tracker reported it. */
  forgeWebSkippedLanding?: boolean
  umami?: {
    track: (
      name: string,
      data?: Record<string, string | number | boolean>,
    ) => void | Promise<unknown>
    identify: (
      id: string,
      data?: Record<string, string | number | boolean>,
    ) => void | Promise<unknown>
  }
}
