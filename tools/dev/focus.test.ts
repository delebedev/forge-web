import { expect, test } from 'bun:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a staged edit still runs related tests during a rename with Storybook offline', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'focus-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd })
  const write = (file: string, source: string) => writeFileSync(join(cwd, 'server', file), source)
  try {
    git('init', '-q')
    mkdirSync(join(cwd, 'server'))
    write('rules.ts', 'export const limit = 2')
    write('deck.ts', "import './rules'; import './editor'")
    write('editor.ts', "import './deck'")
    write(
      'deck.test.ts',
      `import './deck'
      import { test } from 'bun:test'
      test('deck', () => console.log('ran the deck test'))`,
    )
    write('editor.stories.tsx', "import './editor'")
    write('other.test.ts', "import 'bun:test'")
    git('add', 'server')
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.org')
    git('commit', '--no-gpg-sign', '-qm', 'base')
    write('rules.ts', 'export const limit = 3')
    git('add', 'server')
    // The working copy matches HEAD, while the index contains the edit.
    write('rules.ts', 'export const limit = 2')
    write('unrelated.ts', "import './pending-rename'")
    write('new.test.ts', "import 'bun:test'")
    const result = spawnSync(process.execPath, [join(import.meta.dir, 'focus.ts')], {
      cwd,
      env: { ...process.env, STORYBOOK_URL: 'http://127.0.0.1:0' },
      encoding: 'utf8',
    })
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('pending-rename')
    expect(result.stderr).toContain('Storybook')
    expect(result.stdout).toContain('ran the deck test')
    expect(result.stdout).toContain('server/editor.stories.tsx')
    expect(result.stdout).toContain('server/new.test.ts')
    expect(result.stdout).not.toContain('other.test.ts')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
