import type { Page } from '@playwright/test'

export async function openPuzzleEmbed(page: Page, id: string, base = '') {
  const path = '/example-puzzle-embed'
  await page.route(`**${path}`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `
        <button>Start over</button>
        <iframe title="Puzzle board" src="/play/position#puzzle/${id}"
          style="display:block;width:100%;height:90vh;border:0"></iframe>
        <script>
          const frame = document.querySelector('iframe')
          document.querySelector('button').onclick = () => {
            frame.contentWindow.postMessage('restart-puzzle', location.origin)
          }
          window.addEventListener('message', (event) => {
            if (event.origin !== location.origin || event.source !== frame.contentWindow) return
            if (event.data === 'close-puzzle') frame.remove()
            if (event.data?.type === 'puzzle-state') {
              frame.dataset.phase = event.data.phase
              if (event.data.phase === 'loading') frame.dataset.loading = 'true'
            }
          })
        </script>
      `,
    }),
  )
  await page.goto(base + path)
  return page.getByTitle('Puzzle board')
}
