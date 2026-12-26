import { expect, test } from '@playwright/test'
import type { ReactRenderer } from '@storybook/react-vite'
import type { Preview } from 'storybook/preview-api'
import { liveURL, stories } from './catalogue'
import { observeStory, render, type Mode } from './render'

test.beforeEach(observeStory)

const catalogue = await stories()
const selected = ({ tags }: (typeof catalogue)[number]) =>
  liveURL || tags.includes('play-fn') || tags.includes('check-render')

// The static index can miss a play inherited through a spread. Ask the preview for the
// composed stories without mounting them, so an interaction or mode can never drop out quietly.
test('every play and layout mode is selected', async ({ page }) => {
  const omitted = catalogue.filter((entry) => !selected(entry)).map(({ id }) => id)
  await page.goto('/iframe.html')
  const missing = await page.evaluate(async (ids) => {
    const preview = (window as unknown as { __STORYBOOK_PREVIEW__: Preview<ReactRenderer> })
      .__STORYBOOK_PREVIEW__
    await preview.ready()
    const missing = []
    for (const storyId of ids) {
      const story = await preview.loadStory({ storyId })
      if (story.playFunction || Object.keys(story.parameters['modes'] ?? {}).length) {
        missing.push(storyId)
      }
    }
    return missing
  }, omitted)
  expect(missing, 'Declare play directly or add tags: ["check-render"]').toEqual([])
})

for (const { id } of catalogue.filter(selected)) {
  test(id, async ({ page }) => {
    await render(page, id)
    // A story may declare modes: the viewports, globals and reduced motion it must also render in.
    const modes = await page.evaluate(
      () =>
        (
          window as unknown as {
            __STORYBOOK_PREVIEW__: {
              currentRender: { story: { parameters: { modes?: Record<string, Mode> } } }
            }
          }
        ).__STORYBOOK_PREVIEW__.currentRender.story.parameters.modes ?? {},
    )
    for (const [name, mode] of Object.entries(modes)) {
      await test.step(name, () => render(page, id, mode))
    }
  })
}
