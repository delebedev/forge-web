import { liveRelease } from './live-release'

/**
 * Loads a page kept out of the first download. A release replaces the site's files, so a tab from before it may not
 * find the page: that tab reloads onto the live release, once, and its address and saved start bring it back here.
 */
export async function loadPage<T>(
  load: () => Promise<T>,
  release: Pick<typeof liveRelease, 'reloadBeforeStart' | 'reload'> = liveRelease,
): Promise<T> {
  try {
    return await load()
  } catch (error) {
    if ((await release.reloadBeforeStart()) && release.reload()) {
      return new Promise<never>(() => {})
    }
    throw error
  }
}
