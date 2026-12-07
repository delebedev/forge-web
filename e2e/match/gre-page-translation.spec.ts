import { startScenario } from '../support/gre-scenario'
import { authenticateShell, expect, test } from '../support/gre-test'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'
import { collectConsoleErrors } from '../support/gre-browser-observations'

/**
 * Browser page translation replaces each text node with its own `<font>` wrappers, the way
 * Chrome's built-in translation does. React still holds the original text node, so removing it
 * later used to throw `removeChild` NotFoundError and the root error boundary blanked the app.
 */
function translatePage() {
  const translate = () => {
    const root = document.getElementById('app')
    if (!root) {
      return
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      if (node.nodeValue?.trim() && node.parentElement?.tagName !== 'FONT') {
        nodes.push(node)
      }
    }
    for (const node of nodes) {
      const outer = document.createElement('font')
      const inner = document.createElement('font')
      inner.textContent = node.nodeValue
      outer.append(inner)
      node.replaceWith(outer)
    }
  }
  let timer = 0
  new MutationObserver(() => {
    clearTimeout(timer)
    timer = window.setTimeout(translate, 20)
  }).observe(document, { childList: true, subtree: true, characterData: true })
}

test(
  'a translated page keeps the board through game over and back to Play',
  { tag: '@cold' },
  async ({ page }) => {
    // Its own page: the translation observer must not outlive this test.
    const consoleErrors = collectConsoleErrors(page)
    await page.addInitScript(translatePage)

    await authenticateShell(page)
    await startScenario(page, 'terminal-controls')
    await runGreAcceptanceSteps(page, {
      steps: [
        { wait: { action: { type: 'cast', card: 'Lightning Bolt', zone: 'hand' } } },
        { cast: { type: 'cast', card: 'Lightning Bolt', zone: 'hand' } },
        { target: 'opponent' },
        { expect: { outcome: 'Victory' } },
      ],
    })
    await expect(page.getByText('You won by game action', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Back to Play', exact: true }).click()
    await expect(page).toHaveURL(/\/play\/game$/)
    await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeVisible()
    expect(
      consoleErrors.filter((error) => /NotFoundError|removeChild|insertBefore/.test(error)),
    ).toEqual([])
  },
)
