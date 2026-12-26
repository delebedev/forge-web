import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import ts from 'typescript'

const git = (...args: string[]) =>
  execFileSync('git', [...args, '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

// Walk backwards from an edit. A shared module can have many consumers, including cycles.
export function affected(edits: string[], sources: string[]) {
  const consumers = new Map<string, string[]>()
  for (const file of sources) {
    if (!/\.tsx?$/.test(file) || file.endsWith('.d.ts')) {
      continue
    }
    for (const { fileName: path } of ts.preProcessFile(readFileSync(file, 'utf8')).importedFiles) {
      if (!path.startsWith('.') && !path.startsWith('@')) {
        continue
      }
      let resolved: string
      try {
        resolved = Bun.resolveSync(path.split('?')[0]!, resolve(dirname(file)))
      } catch {
        console.warn(`Cannot resolve ${path} in ${file}; selection may be incomplete.`)
        continue
      }
      const target = relative(process.cwd(), resolved)
      const uses = consumers.get(target) ?? []
      uses.push(file)
      consumers.set(target, uses)
    }
  }
  const found = new Set(edits)
  for (const file of found) {
    for (const consumer of consumers.get(file) ?? []) {
      found.add(consumer)
    }
  }
  return [...found].filter((file) => /\.(test|stories)\.tsx?$/.test(file)).sort()
}

if (import.meta.main) {
  const args = Bun.argv.slice(2)
  const list = args.includes('--list')
  const paths = args.filter((arg) => arg !== '--list')
  const edits = paths.length
    ? paths.map((path) => relative(process.cwd(), resolve(path)))
    : [
        ...git('diff', '--name-only', '--cached'),
        ...git('diff', '--name-only'),
        ...git('ls-files', '--others', '--exclude-standard'),
      ]
  const sources = git('ls-files', '--cached', '--others', '--exclude-standard').filter(
    (path) => /^(client\/src|server)\//.test(path) && Bun.file(path).size > 0,
  )
  const matches = affected(
    edits.filter((path) => sources.includes(path)),
    sources,
  )
  if (!matches.length) {
    console.error(
      'No related client/server checks found. Try an explicit file or bun run ci:local.',
    )
    process.exit(1)
  }
  console.log(matches.join('\n'))
  const stories = matches.filter((file) => file.includes('.stories.'))
  if (stories.length) {
    const url = process.env['STORYBOOK_URL']
    if (!url) {
      console.log('For preview links, run bun run storybook and set STORYBOOK_URL.')
    } else {
      try {
        const response = await fetch(new URL('/index.json', url), {
          signal: AbortSignal.timeout(1500),
        })
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }
        const index = await response.json()
        for (const { id, type, importPath } of Object.values(index.entries) as {
          id: string
          type: string
          importPath: string
        }[]) {
          if (type === 'story' && stories.includes(importPath.replace(/^\.\//, ''))) {
            console.log(new URL(`/?path=/story/${id}`, url).href)
          }
        }
      } catch {
        console.warn('Storybook index unavailable; skipping preview links.')
      }
    }
  }
  const units = matches.filter((file) => file.includes('.test.'))
  if (!units.length) {
    console.log('Preview only. No related unit tests.')
  }
  if (!list && units.length) {
    mkdirSync('test-results', { recursive: true })
    const regular = units.filter((file) => !file.endsWith('/browser-replay-lifecycle.test.ts'))
    if (regular.length) {
      await Bun.$`bun test ${regular.map((file) => `./${file}`)}`
    }
    if (regular.length !== units.length) {
      await Bun.$`bun run test:replay-memory`
    }
  }
}
