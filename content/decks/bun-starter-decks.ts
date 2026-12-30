import { readFileSync } from 'node:fs'
import { loadStarterDecks } from './starter-decks.ts'

/** The development seeder and tests read the same inventory the client bundles. */
export const starterDecks = loadStarterDecks((file) =>
  readFileSync(new URL(file, import.meta.url), 'utf8'),
)
