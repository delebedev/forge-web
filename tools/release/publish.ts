/**
 * Sends a release to the server and plays on it whenever the server asks (docs/ci.md, "Releases").
 *
 *   bun tools/release/publish.ts <commit> <archive> <record> ssh [options] <host>
 *
 * One connection carries everything: the archive, the way to the trial copy, which has no address of
 * its own, and these lines:
 *
 *   server: trial <login code>   the new version runs on a copy of the data   answer: go | stop
 *   server: live                 players get the new version                  answer: keep | undo
 *   server: kept <commit>        it stays; the commit its server program is from
 *
 * No answer, or a lost connection, means stop or undo. Writes the record of what is live only after `kept`.
 *
 * SELF_STARTED=on: nobody started this release by hand, so the server first hears what is in it and decides. `dry`
 * asks the same and never sends the archive.
 *
 *   server: send                 it may go out now                            the archive follows
 *   server: ends <reason>        nothing goes out, and that is no failure
 *
 * Exits 0 only after `kept` or `ends`.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'

const [commit, archive, record, ...ssh] = Bun.argv.slice(2)
if (!commit || !archive || !record || ssh.length === 0) {
  throw new Error('Usage: publish.ts <commit> <archive> <record> ssh [options] <host>')
}
const selfStarted = process.env['SELF_STARTED'] ?? ''
if (!['', 'on', 'dry'].includes(selfStarted)) {
  throw new Error(`Unknown SELF_STARTED: ${selfStarted}`)
}
// Short: a socket's path has a limit of about 100 characters.
const shared = mkdtempSync('/tmp/publish-')
const connection = ['-o', `ControlPath=${shared}/ssh`]

/** The trial copy for the robot: each of its connections becomes a session of our SSH connection. */
const trial = createServer((socket) => {
  const [command, ...args] = [...ssh, ...connection, 'trial']
  const session = spawn(command!, args, { stdio: ['pipe', 'pipe', 'ignore'] })
  socket.pipe(session.stdin).on('error', () => socket.destroy())
  session.stdout.pipe(socket).on('error', () => session.kill())
  socket.on('close', () => session.kill())
}).listen(0, '127.0.0.1')
await once(trial, 'listening')
const trialUrl = `http://127.0.0.1:${(trial.address() as AddressInfo).port}`

/** The robot's game, once more if it fails. */
async function plays(env: Record<string, string>): Promise<boolean> {
  for (const attempt of [1, 2]) {
    const robot = Bun.spawn({
      cmd: ['bun', `${import.meta.dir}/production-smoke.ts`, '--release', commit!],
      env: { ...process.env, ...env },
      stdin: 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if ((await robot.exited) === 0) {
      return true
    }
    console.error(`The robot failed, attempt ${attempt} of 2`)
  }
  return false
}

const file = Bun.file(archive)
// The server refuses a commit older than the live one: GitHub can start a run late.
const committed = await Bun.$`git show -s --format=%ct ${commit}`.text()
let command = `release ${commit} ${committed.trim()} ${file.size}`
if (selfStarted) {
  const { releaseId } = await Bun.$`tar -xzOf ${archive} static/browser-engine/release.json`.json()
  const program = await Bun.$`tar -xzOf ${archive} server/bin/server`.quiet().arrayBuffer()
  const claim = `${releaseId} ${new Bun.CryptoHasher('sha256').update(program).digest('hex')}`
  command =
    selfStarted === 'on' ? `${command} ${claim}` : `rehearse ${commit} ${committed.trim()} ${claim}`
}
const server = Bun.spawn({
  cmd: [
    ...ssh,
    ...connection,
    ...['-o', 'ControlMaster=yes', '-o', 'ServerAliveInterval=15'],
    command,
  ],
  stdin: 'pipe',
  stdout: 'pipe',
  stderr: 'inherit',
})
async function send(): Promise<void> {
  for await (const chunk of file.stream()) {
    server.stdin.write(chunk)
    await server.stdin.flush()
  }
}
function upload(): void {
  // The server may refuse before it has read everything; its own message then says why.
  send().catch((error: unknown) => console.error(`Upload ended: ${String(error)}`))
}
if (!selfStarted) {
  upload()
}

async function answer(word: string): Promise<void> {
  console.log(`Answer: ${word}`)
  server.stdin.write(`${word}\n`)
  await server.stdin.flush()
}

let live = false
let kept = false
let ended = ''
for await (const line of createInterface({ input: Readable.fromWeb(server.stdout) })) {
  const [word, value] = line.split(' ')
  if (word === 'send') {
    upload()
  } else if (word === 'ends') {
    ended = line.slice('ends '.length)
  } else if (word === 'trial') {
    console.log('The new version runs on a copy of the data')
    const passed = await plays({
      FORGE_WEB_PRODUCTION_URL: trialUrl,
      FORGE_WEB_TRIAL_CODE: value!,
    })
    await answer(passed ? 'go' : 'stop')
  } else if (word === 'live') {
    live = true
    console.log('Players get the new version')
    await answer((await plays({})) ? 'keep' : 'undo')
  } else if (word === 'kept') {
    kept = true
    const release = {
      frontend: commit,
      backend: value,
      run_id: Number(process.env['GITHUB_RUN_ID']),
      kind: value === commit ? 'full' : 'web',
      deployed_at: new Date().toISOString(),
    }
    await Bun.write(record, JSON.stringify(release))
  }
}
const status = await server.exited
if (kept) {
  console.log(`Released ${commit}`)
} else if (ended && status === 0) {
  console.log(`Nothing released. ${ended}`)
  if (process.env['GITHUB_STEP_SUMMARY']) {
    appendFileSync(process.env['GITHUB_STEP_SUMMARY'], `Nothing released. ${ended}\n`)
  }
} else if (live) {
  console.log(
    `Not confirmed (${status}). If the server does not say above what players get, /version.json on the site does`,
  )
} else {
  console.log(`Not released (the server ended with ${status})`)
}
rmSync(shared, { recursive: true, force: true })
process.exit(kept || (ended && status === 0) ? 0 : 1)
