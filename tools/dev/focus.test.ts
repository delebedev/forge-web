import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a staged edit reaches a test and story through a cycle and includes new tests', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'focus-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd })
  const write = (file: string, source: string) => writeFileSync(join(cwd, 'server', file), source)
  try {
    git('init', '-q')
    mkdirSync(join(cwd, 'server'))
    write('rules.ts', 'export const limit = 2')
    write('deck.ts', "import './rules'; import './editor'")
    write('editor.ts', "import './deck'")
    write('deck.test.ts', "import './deck'")
    write('editor.stories.tsx', "import './editor'")
    write('other.test.ts', "import 'bun:test'")
    git('add', 'server')
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.org')
    git('commit', '--no-gpg-sign', '-qm', 'base')
    write('rules.ts', 'export const limit = 3')
    git('add', 'server')
    write('new.test.ts', "import 'bun:test'")
    const result = execFileSync(process.execPath, [join(import.meta.dir, 'focus.ts'), '--list'], {
      cwd,
      env: { ...process.env, STORYBOOK_URL: '' },
      encoding: 'utf8',
    })
    expect(result).toContain('server/deck.test.ts')
    expect(result).toContain('server/editor.stories.tsx')
    expect(result).toContain('server/new.test.ts')
    expect(result).not.toContain('other.test.ts')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
