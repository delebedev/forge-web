import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CODE = '481516'
let directory: string

function script(name: string, body: string): void {
  writeFileSync(join(directory, name), `#!/bin/bash\n${body}\n`)
  chmodSync(join(directory, name), 0o755)
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'publish-'))
  writeFileSync(join(directory, 'archive'), 'the release')
  // The server: reads the archive, then asks as release.py does and notes the answers.
  script(
    'ssh',
    `cd "${directory}"
if [ "\${@: -1}" = trial ]; then read -r line; echo "copy: $line"; exit; fi
printf '%s\\n' "\${@: -1}" > log
head -c 11 >> log; echo >> log
echo "trial ${CODE}"; read -r answer; echo "$answer" >> log
[ "$answer" = go ] || exit 1
echo live; read -r answer; echo "$answer" >> log
[ "$answer" = keep ] || exit 1
echo kept def`,
  )
  script('git', '[ "$*" = "show -s --format=%ct abc" ] && echo 1700000000')
  // The robot: takes its next result from $ROBOT and notes where it played.
  script(
    'bun',
    `n=$(cat "${directory}/games" 2>/dev/null | wc -l)
answer=live
if [ -n "$FORGE_WEB_PRODUCTION_URL" ]; then
  exec 3<> "/dev/tcp/127.0.0.1/\${FORGE_WEB_PRODUCTION_URL##*:}"; echo hello >&3; read -r answer <&3
fi
echo "$answer $FORGE_WEB_TRIAL_CODE" >> "${directory}/games"
[ "\${ROBOT:n:1}" = 1 ]`,
  )
})
afterAll(() => rmSync(directory, { recursive: true, force: true }))

const TRIAL = `copy: hello ${CODE}`
const LIVE = 'live '

for (const [what, robot, answers, games, exit] of [
  ['passes both times', '11', ['go', 'keep'], [TRIAL, LIVE], 0],
  ['passes the copy on its second try', '011', ['go', 'keep'], [TRIAL, TRIAL, LIVE], 0],
  ['fails the copy twice', '00', ['stop'], [TRIAL, TRIAL], 1],
  ['fails the live site twice', '100', ['go', 'undo'], [TRIAL, LIVE, LIVE], 1],
] as const) {
  test(`a robot that ${what} answers ${answers.join(', ')}`, async () => {
    rmSync(join(directory, 'games'), { force: true })
    rmSync(join(directory, 'record'), { force: true })
    const { FORGE_WEB_PRODUCTION_URL: _url, FORGE_WEB_TRIAL_CODE: _code, ...env } = process.env
    const run = Bun.spawn({
      cmd: [
        process.execPath,
        `${import.meta.dir}/publish.ts`,
        'abc',
        join(directory, 'archive'),
        join(directory, 'record'),
        join(directory, 'ssh'),
        'host',
      ],
      env: { ...env, PATH: `${directory}:${process.env['PATH']}`, ROBOT: robot },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, error] = await Promise.all([
      new Response(run.stdout).text(),
      new Response(run.stderr).text(),
    ])
    expect(await run.exited).toBe(exit)
    const log = readFileSync(join(directory, 'log'), 'utf8').trim().split('\n')
    expect(log).toEqual(['release abc 1700000000 11', 'the release', ...answers])
    expect(readFileSync(join(directory, 'games'), 'utf8').split('\n').slice(0, -1)).toEqual([
      ...games,
    ])
    expect(out + error).not.toContain(CODE)
    // Only a release that stayed is recorded.
    const record = Bun.file(join(directory, 'record'))
    expect(await record.exists()).toBe(exit === 0)
    if (exit === 0) {
      expect(await record.json()).toMatchObject({ frontend: 'abc', backend: 'def', kind: 'web' })
    }
  })
}
