import { readFileSync } from 'node:fs'

// Never let a developer's running preview replace the built catalogue in CI.
export const liveURL = !process.env['CI'] && process.env['STORYBOOK_URL']

type Entry = { id: string; type: 'story' | 'docs'; tags: string[] }

export async function stories() {
  const index = JSON.parse(
    liveURL
      ? await (await fetch(new URL('/index.json', liveURL))).text()
      : readFileSync('storybook-static/index.json', 'utf8'),
  ) as {
    entries: Record<string, Entry>
  }
  return Object.values(index.entries).filter((entry) => entry.type === 'story')
}
