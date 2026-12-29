import { setTimeout } from 'node:timers/promises'

const PR_EVENTS = ['pull_request', 'workflow_dispatch']

export function reusableProof(proof, tree, runId) {
  return (
    proof?.schema === 3 &&
    proof.tree === tree &&
    /^[0-9a-f]{40}$/.test(tree) &&
    /^[0-9a-f]{40}$/.test(proof.sha) &&
    proof.scope === 'full' &&
    proof.breadth === 'full' &&
    Number(runId) > 0 &&
    proof.runId === Number(runId)
  )
}

export function assertGate(needs, reused, scope, breadth) {
  if (!['pr', 'full'].includes(breadth) || (reused && breadth !== 'full')) {
    throw new Error(`Invalid proof breadth: ${breadth}`)
  }
  if (!['docs', 'web', 'full'].includes(scope)) {
    throw new Error(`Unknown CI scope: ${scope}`)
  }
  const web = !reused && scope !== 'docs'
  const built = !reused && scope === 'full'
  const expected = {
    changes: 'success',
    ui: web ? 'success' : 'skipped',
    frontend: web ? 'success' : 'skipped',
    storybook: web ? 'success' : 'skipped',
    server: built ? 'success' : 'skipped',
    'browser-runtime': built ? 'success' : 'skipped',
    'browser-runtime-test': built ? 'success' : 'skipped',
    'wasm-parity': built ? 'success' : 'skipped',
    'engine-messages': built ? 'success' : 'skipped',
    runtime: built ? 'success' : 'skipped',
  }
  for (const [job, result] of Object.entries(expected)) {
    if (needs[job]?.result !== result) {
      throw new Error(`${job}: expected ${result}, got ${needs[job]?.result}`)
    }
  }
}

async function mergedStackTip(github, context, pull) {
  const { owner, repo } = context.repo
  const number = pull.stack?.number
  if (!Number.isSafeInteger(number) || number <= 0 || pull.stack.base?.ref !== 'main') {
    return null
  }
  const { data: stack } = await github.request('GET /repos/{owner}/{repo}/stacks/{number}', {
    owner,
    repo,
    number,
  })
  const members = stack.pull_requests
  if (
    stack.number !== number ||
    stack.open !== false ||
    stack.base?.ref !== 'main' ||
    !Array.isArray(members) ||
    members.length !== pull.stack.size ||
    !members.some((member) => member.number === pull.number && member.merged_at)
  ) {
    return null
  }
  const tipNumber = members.at(-1)?.number
  if (!Number.isSafeInteger(tipNumber) || tipNumber <= 0) {
    return null
  }
  const { data: tip } = await github.rest.pulls.get({ owner, repo, pull_number: tipNumber })
  return tip.number === tipNumber &&
    tip.merged_at &&
    tip.merge_commit_sha === context.sha &&
    tip.head.repo?.full_name === `${owner}/${repo}` &&
    tip.stack?.number === number &&
    tip.stack.base?.ref === 'main' &&
    tip.stack.position === members.length &&
    tip.stack.size === members.length
    ? tip
    : null
}

export async function findPrRun(github, context, sleep = setTimeout) {
  const { owner, repo } = context.repo
  const { data: pulls } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
    owner,
    repo,
    commit_sha: context.sha,
  })
  for (const pull of pulls) {
    if (
      !pull.merged_at ||
      pull.merge_commit_sha !== context.sha ||
      pull.base.ref !== 'main' ||
      pull.head.repo?.full_name !== `${owner}/${repo}`
    ) {
      continue
    }
    const candidate = (await mergedStackTip(github, context, pull)) ?? pull
    // The required gate can finish before the workflow's final report.
    for (let attempt = 0; attempt <= 24; attempt++) {
      const { data } = await github.rest.actions.listWorkflowRuns({
        owner,
        repo,
        workflow_id: 'web-ci.yml',
        head_sha: candidate.head.sha,
        per_page: 10,
      })
      const runs = data.workflow_runs.filter(
        // The Leyline pin workflow dispatches Web CI on its pull request head.
        (run) => run.head_sha === candidate.head.sha && PR_EVENTS.includes(run.event),
      )
      for (const run of runs.filter(
        (run) => run.status === 'completed' && run.conclusion === 'success',
      )) {
        const { data: artifacts } = await github.rest.actions.listWorkflowRunArtifacts({
          owner,
          repo,
          run_id: run.id,
          name: 'ci-proof',
        })
        if (artifacts.total_count > 0) {
          return run.id
        }
      }
      if (
        attempt === 24 ||
        !runs.some((run) => run.status !== 'completed' && run.conclusion == null)
      ) {
        break
      }
      await sleep(5000)
    }
  }
  return null
}

/** The newest Web CI run of a commit on main. */
async function mainRun(github, repo, sha) {
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: 'web-ci.yml',
    head_sha: sha,
    per_page: 20,
  })
  return data.workflow_runs
    .filter(
      (run) =>
        run.head_sha === sha &&
        run.head_branch === 'main' &&
        ['push', 'workflow_dispatch'].includes(run.event),
    )
    .sort((a, b) => b.id - a.id)[0]
}

async function gatePassed(github, repo, run) {
  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
    ...repo,
    run_id: run.id,
  })
  return jobs.some((job) => job.name === 'CI gate' && job.conclusion === 'success')
}

/** Whether main's CI has passed at this commit. It never waits: an unfinished run has not passed. */
export async function mainPassed(github, repo, sha) {
  const run = await mainRun(github, repo, sha)
  return (
    run?.status === 'completed' &&
    run.conclusion === 'success' &&
    (await gatePassed(github, repo, run))
  )
}

export async function waitForMainCi(github, context, core, sleep = setTimeout) {
  if (context.ref !== 'refs/heads/main') {
    throw new Error('Production publication requires main')
  }
  for (let attempt = 0; attempt < 180; attempt++) {
    const run = await mainRun(github, context.repo, context.sha)
    if (run?.status === 'completed') {
      if (run.conclusion !== 'success') {
        throw new Error(`Main CI ${run.id} ended with ${run.conclusion}`)
      }
      if (!(await gatePassed(github, context.repo, run))) {
        throw new Error(`Main CI ${run.id} has no successful CI gate`)
      }
      core.info(`Main CI ${run.id} passed for ${context.sha}`)
      return run.id
    }
    if (attempt === 0) {
      core.info(`Waiting up to 45 minutes for main CI at ${context.sha}`)
    }
    await sleep(15_000)
  }
  throw new Error(`No successful main CI for ${context.sha} within 45 minutes`)
}
