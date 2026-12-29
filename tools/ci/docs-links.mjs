// Fails on a relative Markdown link whose file or heading does not exist (docs/ci.md).
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The text with code blanked out, line for line: links and headings in code are examples. */
function prose(text) {
  let fence = null
  return text
    .split('\n')
    .map((line) => {
      const mark = /^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(line)?.[1]
      if (fence) {
        fence = mark?.startsWith(fence) ? null : fence
        return ''
      }
      fence = mark ?? null
      return mark ? '' : line
    })
    .join('\n')
}

/** Anchors as GitHub makes them from headings, plus explicit ones. */
export function anchors(text) {
  const found = new Set()
  const body = prose(text)
  for (const [, heading] of body.matchAll(/^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/gm)) {
    const slug = heading
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replaceAll(' ', '-')
    let anchor = slug
    for (let copy = 1; found.has(anchor); copy++) {
      anchor = `${slug}-${copy}`
    }
    found.add(anchor)
  }
  for (const [, id] of body.matchAll(/<\w+[^>]*\s(?:id|name)="([^"]+)"/g)) {
    found.add(id)
  }
  return found
}

function links(text) {
  const body = prose(text).replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, (code) =>
    ' '.repeat(code.length),
  )
  const patterns = [
    /\]\(\s*<?([^\s()<>]+(?:\([^\s()]*\)[^\s()<>]*)*)>?(?:\s+["'(][^\n]*?["')])?\s*\)/g,
    /^ {0,3}\[[^\]^][^\]]*\]:\s*<?([^\s>]+)/gm,
    /<(?:a|img)\b[^>]*\s(?:href|src)="([^"]+)"/g,
  ]
  return patterns.flatMap((pattern) =>
    [...body.matchAll(pattern)].map((match) => ({
      target: match[1],
      line: body.slice(0, match.index).split('\n').length,
    })),
  )
}

/** Broken links as `file:line: target`. `files` are the tracked paths, `submodules` those of other repositories. */
export function brokenLinks(files, submodules, read) {
  const known = new Set(['.'])
  for (const file of files) {
    for (let path = file; path !== '.'; path = posix.dirname(path)) {
      known.add(path)
    }
  }
  const broken = []
  for (const file of files.filter((path) => path.endsWith('.md'))) {
    for (const { target, line } of links(read(file))) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) {
        continue
      }
      const [link, hash] = target.split('#')
      const name = decodeURIComponent(link.split('?')[0])
      const path = !name
        ? file
        : posix
            .normalize(name.startsWith('/') ? `.${name}` : posix.join(posix.dirname(file), name))
            .replace(/(.)\/$/, '$1')
      if (submodules.some((module) => path.startsWith(`${module}/`))) {
        continue
      }
      if (
        !known.has(path) ||
        (hash && path.endsWith('.md') && !anchors(read(path)).has(decodeURIComponent(hash)))
      ) {
        broken.push(`${file}:${line}: ${target}`)
      }
    }
  }
  return broken
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  // Tracked paths rather than the disk: they are case-sensitive on every machine.
  const tracked = execFileSync('git', ['ls-files', '-sz'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .map((entry) => ({ mode: entry.slice(0, 6), path: entry.slice(entry.indexOf('\t') + 1) }))
  const paths = (mode) => tracked.filter((entry) => entry.mode === mode).map((entry) => entry.path)
  const broken = brokenLinks(
    tracked.map((entry) => entry.path),
    paths('160000'),
    (path) => readFileSync(path, 'utf8'),
  )
  if (broken.length) {
    console.error(`Broken documentation links:\n${broken.map((link) => `  ${link}`).join('\n')}`)
    process.exit(1)
  }
  console.log('Documentation links resolve')
}
