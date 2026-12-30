import { reportDiagnostic } from '@shared/observability/reporting'
import { liveRelease } from './live-release'

/**
 * Loads a page kept out of the first download. A release replaces the site's files, so a tab from before it may not
 * find the page: that tab reloads onto the live release, once, and its address and saved start bring it back here.
 * Any other failure is reported, and the caller shows it.
 */
export async function loadPage<T>(
  load: () => Promise<T>,
  release: Pick<typeof liveRelease, 'reloadBeforeStart' | 'reload' | 'reloading'> = liveRelease,
): Promise<T> {
  try {
    return await load()
  } catch (error) {
    const reload = release.reloading || (await release.reloadBeforeStart())
    if (reload && (release.reloading || release.reload())) {
      return new Promise<never>(() => {})
    }
    reportDiagnostic(error, 'Page did not load', { failure_category: 'page-load' })
    throw error
  }
}
