import { test } from '@playwright/test'
import { stories } from './catalogue'
import { observeStory, render, type Mode } from './render'

test.beforeEach(observeStory)

for (const { id } of await stories()) {
  test(id, async ({ page }) => {
    await render(page, id)
    // A story may declare modes: the viewports, globals and reduced motion it must also render in.
    const modes = await page.evaluate(
      () =>
        (
          window as unknown as {
            __STORYBOOK_PREVIEW__: {
              currentRender?: { story?: { parameters?: { modes?: Record<string, Mode> } } }
            }
          }
        ).__STORYBOOK_PREVIEW__.currentRender?.story?.parameters?.modes ?? {},
    )
    for (const [name, mode] of Object.entries(modes)) {
      await test.step(name, () => render(page, id, mode))
    }
  })
}
