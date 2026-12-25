import { localStore } from '@shared/browser-storage'

/** Hides card art on every page of a local or test run. See "Hide card art" in docs/local-iteration.md. */
const HIDE_KEY = 'forge-web.hide-card-art'

let hidden = localStore.getItem(HIDE_KEY) === 'true'

/** Storybook's Card art toolbar item. A page reads the saved value once, when it loads. */
export function setCardPicturesHidden(next: boolean): void {
  hidden = next
}

/**
 * The address to show a picture of a card from. With card art hidden it is a plain picture of the
 * same size, so the layout stays and nothing asks the image host.
 */
export function cardPicture(url: string, width = 488, height = 680): string {
  if (!hidden || !url) {
    return url
  }
  const blank = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#4a4d55"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(blank)}`
}
