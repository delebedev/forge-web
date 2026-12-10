declare const __GIT_SHA__: string

interface Window {
  /** Set by `public/analytics-filter.js`: the route pattern analytics reports for a pathname. */
  forgeWebAnalyticsPath?: (pathname: string) => string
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
