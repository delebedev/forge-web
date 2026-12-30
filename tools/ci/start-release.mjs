import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { waitForMainCi } from './ci-proof.mjs'

/** Whether players would get the same product: Web CI's docs scope, over everything since the live commit. */
function onlyDocsSince(revision, checkout) {
  const scope = fileURLToPath(new URL('ci_scope.py', import.meta.url))
  try {
    return (
      execFileSync('python3', [scope, checkout, revision], { encoding: 'utf8' }).trim() === 'docs'
    )
  } catch {
    return false
  }
}

/** Production release runs that went wrong and that no green run started by hand has followed. */
async function redRelease(github, repo) {
  const latest = async (query) => {
    const { data } = await github.rest.actions.listWorkflowRuns({
      ...repo,
      workflow_id: 'publish-web.yml',
      branch: 'main',
      per_page: 1,
      ...query,
    })
    return data.workflow_runs[0]
  }
  const byHand = await latest({ status: 'success', event: 'workflow_dispatch' })
  for (const status of ['failure', 'timed_out']) {
    const red = await latest({ status })
    // By the end of each run: the two can overlap.
    if (red && !(byHand && Date.parse(byHand.updated_at) > Date.parse(red.updated_at))) {
      return red
    }
  }
  return null
}

/**
 * Whether a release nobody started by hand goes on (docs/ci.md, "Releases that start by themselves"). Sets the output
 * `mode` when it does; otherwise the summary says why not. What players may get now is the server's decision, later.
 */
export async function startRelease(
  github,
  context,
  core,
  mode,
  load = fetch,
  sleep,
  checkout = '.',
) {
  const stop = (reason) => core.summary.addRaw(`Not started: ${reason}`, true).write()
  if (mode !== 'on' && mode !== 'dry') {
    return stop('switched off')
  }
  const response = await load('https://forgeweb.app/version.json', {
    headers: { 'User-Agent': 'forge-web-release/1', 'Cache-Control': 'no-cache' },
  })
  const { revision } = await response.json()
  if (!/^[0-9a-f]{7,40}$/.test(revision)) {
    throw new Error('The live site does not name its commit')
  }
  if (context.sha.startsWith(revision)) {
    return stop(`players already have ${revision}`)
  }
  if (onlyDocsSince(revision, checkout)) {
    return stop(`only docs changed since ${revision}`)
  }
  const red = await redRelease(github, context.repo)
  if (red) {
    return stop(`${red.html_url} failed. A green release started by hand lifts this`)
  }
  try {
    await waitForMainCi(github, context, core, sleep)
  } catch (error) {
    return stop(error.message)
  }
  core.setOutput('mode', mode)
}
