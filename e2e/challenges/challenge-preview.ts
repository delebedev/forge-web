import { rmSync } from 'node:fs'
import { preview } from 'vite'
import { PuzzleCatalogSchema } from '../../server/contract/wire-schemas'
import { startServer, tempStateDir } from '../server-parity/server'

export async function challengePreview() {
  const stateDir = tempStateDir()
  const api = await startServer({ stateDir })
  try {
    const web = await preview({
      preview: { host: '127.0.0.1', port: 0, strictPort: true, proxy: { '/api': api.url } },
    })
    return {
      base: web.resolvedUrls!.local[0]!,
      async catalog() {
        const response = await fetch(new URL('/api/puzzles', web.resolvedUrls!.local[0]!))
        return PuzzleCatalogSchema.parse(await response.json())
      },
      async close() {
        web.httpServer.close()
        await api.stop()
        rmSync(stateDir, { recursive: true, force: true })
      },
    }
  } catch (error) {
    await api.stop()
    rmSync(stateDir, { recursive: true, force: true })
    throw error
  }
}
