// Keeps one pull request that moves the `leyline` submodule to Leyline main, so
// Web CI tests each new Leyline main commit before the release pin bump.
// The updater owns the pin branch only while the branch holds exactly its own
// single commit on top of main; any other commit makes it leave the branch alone.

export const PIN_BRANCH = 'automation/leyline-pin'
export const UPDATER = 'github-actions[bot]'
export const LEYLINE = { owner: 'delebedev', repo: 'leyline' }
const CI_WORKFLOW = 'web-ci.yml'
const SKIP_MARKER = 'leyline-pin-skip'

export const short = (sha) => sha.slice(0, 7)

export function pinTitle(target) {
  return `Pin Leyline main ${short(target)}`
}

// `ahead` lists the pin branch commits that are not on main.
export function updaterOwns(ahead) {
  return (
    ahead.length <= 1 &&
    ahead.every(
      (commit) =>
        commit.author?.login === UPDATER &&
        commit.committer?.login === UPDATER &&
        commit.commit.message.startsWith('Pin Leyline main '),
    )
  )
}

// `range` is the Leyline compare status from main's pin to the target.
export function plan({ range, pull, owned, branchPin, target, ciActive }) {
  if (range === 'identical' || range === 'behind') {
    return pull && owned ? { action: 'close' } : { action: 'noop' }
  }
  if (range !== 'ahead') {
    return { action: 'diverged' }
  }
  if (!pull) {
    return { action: 'open' }
  }
  if (!owned) {
    return { action: 'foreign' }
  }
  if (branchPin === target) {
    return ciActive === null ? { action: 'dispatch' } : { action: 'current' }
  }
  return ciActive ? { action: 'wait' } : { action: 'update' }
}

export function pinBody({ from, target, mainSha, pulls, direct, truncated }) {
  const changes = [
    ...pulls.map((pull) => `- delebedev/leyline#${pull.number} ${pull.title}`),
    ...direct.map((commit) => `- \`${short(commit.sha)}\` ${commit.subject}`),
  ]
  if (truncated) {
    changes.push('- More commits than the compare API returns; see the full range.')
  }
  return [
    '## What changes',
    '',
    `Brings Forge Web to Leyline main \`${short(target)}\` from \`${short(from)}\`. Leyline changes in this range:`,
    '',
    ...(changes.length ? changes : ['- No commits found in the range.']),
    '',
    `Full range: https://github.com/${LEYLINE.owner}/${LEYLINE.repo}/compare/${from}...${target}`,
    '',
    '## Evidence',
    '',
    `- Claim: Web CI on this head runs Forge Web main \`${short(mainSha)}\` against Leyline \`${short(target)}\`.`,
    '- Regression: the regressions are in the Leyline pull requests above; this change only moves the pin.',
    `- Heads: Browser runtime CI on this pull request runs Leyline \`${target}\`.`,
    '- Not verified: Web desktop play at this exact pin.',
    '',
    '## Review focus',
    '',
    'The Leyline pin workflow rebuilds this branch from main whenever Leyline main moves.',
    'A commit pushed by anyone else stops those updates until this pull request merges or closes.',
  ].join('\n')
}

// Groups a Leyline compare range by the merged pull request that introduced each commit.
export async function rangeEntries(github, commits) {
  const pulls = new Map()
  const direct = []
  for (const commit of commits) {
    const { data } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
      ...LEYLINE,
      commit_sha: commit.sha,
    })
    const merged = data.filter((pull) => pull.merged_at && pull.base.ref === 'main')
    for (const pull of merged) {
      pulls.set(pull.number, { number: pull.number, title: pull.title })
    }
    if (!merged.length) {
      direct.push({ sha: commit.sha, subject: commit.commit.message.split('\n')[0] })
    }
  }
  return { pulls: [...pulls.values()].sort((a, b) => a.number - b.number), direct }
}

async function pinAt(github, repo, ref) {
  const { data } = await github.rest.repos.getContent({ ...repo, path: 'leyline', ref })
  if (data.type !== 'submodule') {
    throw new Error(`leyline at ${ref} is ${data.type}, not a submodule`)
  }
  return data.sha
}

async function branchHead(github, repo) {
  try {
    const { data } = await github.rest.git.getRef({ ...repo, ref: `heads/${PIN_BRANCH}` })
    return data.object.sha
  } catch (error) {
    if (error.status === 404) {
      return null
    }
    throw error
  }
}

// null: no Web CI run exists for the sha; true: one is queued or running.
async function ciState(github, repo, sha) {
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: CI_WORKFLOW,
    head_sha: sha,
    per_page: 20,
  })
  const runs = data.workflow_runs.filter((run) => run.head_sha === sha)
  if (!runs.length) {
    return null
  }
  return runs.some((run) => run.status !== 'completed')
}

async function commentOnce(github, repo, number, target, body) {
  const marker = `<!-- ${SKIP_MARKER}:${target} -->`
  const comments = await github.paginate(github.rest.issues.listComments, {
    ...repo,
    issue_number: number,
    per_page: 100,
  })
  if (comments.some((comment) => comment.body?.includes(marker))) {
    return
  }
  await github.rest.issues.createComment({
    ...repo,
    issue_number: number,
    body: `${body}\n\n${marker}`,
  })
}

export async function updatePin(github, context, core, requested = '') {
  const repo = context.repo
  const { data: main } = await github.rest.repos.getBranch({ ...repo, branch: 'main' })
  const mainSha = main.commit.sha
  const mainPin = await pinAt(github, repo, mainSha)
  const { data: leylineMain } = await github.rest.repos.getBranch({ ...LEYLINE, branch: 'main' })
  let target = leylineMain.commit.sha
  if (requested) {
    const { data } = await github.rest.repos.compareCommitsWithBasehead({
      ...LEYLINE,
      basehead: `${requested}...${target}`,
    })
    if (!['ahead', 'identical'].includes(data.status)) {
      throw new Error(`${requested} is not on Leyline main`)
    }
    target = data.base_commit.sha
  }

  const { data: range } = await github.rest.repos.compareCommitsWithBasehead({
    ...LEYLINE,
    basehead: `${mainPin}...${target}`,
    per_page: 100,
  })
  const head = await branchHead(github, repo)
  const { data: openPulls } = await github.rest.pulls.list({
    ...repo,
    head: `${repo.owner}:${PIN_BRANCH}`,
    base: 'main',
    state: 'open',
  })
  const pull = openPulls[0] ?? null
  let owned = true
  let branchPin = null
  let ciActive = null
  if (head) {
    const { data } = await github.rest.repos.compareCommitsWithBasehead({
      ...repo,
      basehead: `${mainSha}...${head}`,
    })
    owned = updaterOwns(data.commits)
    branchPin = await pinAt(github, repo, head)
    ciActive = await ciState(github, repo, head)
  }

  const decision = plan({ range: range.status, pull, owned, branchPin, target, ciActive })
  const summary = core.summary
    .addHeading('Leyline pin')
    .addList([
      `Forge Web main ${short(mainSha)} pins Leyline ${short(mainPin)}`,
      `Target Leyline main ${short(target)} (${range.status}, ${range.ahead_by} ahead)`,
      `Pin branch ${head ? short(head) : 'absent'}, ${owned ? 'updater-owned' : 'has other commits'}`,
      `Decision: ${decision.action}`,
    ])

  const dispatch = async () => {
    await github.rest.actions.createWorkflowDispatch({
      ...repo,
      workflow_id: CI_WORKFLOW,
      ref: PIN_BRANCH,
    })
  }

  switch (decision.action) {
    case 'noop':
      summary.addRaw('Main already pins Leyline main or a later commit.')
      break
    case 'close':
      await github.rest.issues.createComment({
        ...repo,
        issue_number: pull.number,
        body: `Main already pins Leyline \`${short(mainPin)}\`, which includes \`${short(target)}\`. Closing this pin pull request.`,
      })
      await github.rest.pulls.update({ ...repo, pull_number: pull.number, state: 'closed' })
      summary.addRaw(`Closed #${pull.number}.`)
      break
    case 'diverged':
      summary.addRaw(
        `Main pins Leyline ${short(mainPin)}, which is not on Leyline main. Pin Leyline by hand once that commit is merged.`,
      )
      break
    case 'foreign': {
      const message = `Leyline main moved to \`${short(target)}\`, but this branch has commits from someone other than the pin workflow, so the workflow left it alone. Move the pin yourself, or close this pull request to let the workflow open a fresh one.`
      await commentOnce(github, repo, pull.number, target, message)
      summary.addRaw(`Skipped #${pull.number}: the pin branch has other commits.`)
      break
    }
    case 'current':
      summary.addRaw(`#${pull.number} already pins ${short(target)} and has Web CI.`)
      break
    case 'wait':
      summary.addRaw(`Web CI is still running on ${short(head)}; the next run moves the pin.`)
      break
    case 'dispatch':
      await dispatch()
      summary.addRaw(`Started Web CI on ${short(head)}.`)
      break
    case 'open':
    case 'update': {
      const title = pinTitle(target)
      const { data: tree } = await github.rest.git.createTree({
        ...repo,
        base_tree: main.commit.commit.tree.sha,
        tree: [{ path: 'leyline', mode: '160000', type: 'commit', sha: target }],
      })
      const { data: commit } = await github.rest.git.createCommit({
        ...repo,
        message: `${title}\n\nLeyline ${target}.`,
        tree: tree.sha,
        parents: [mainSha],
      })
      // Rebuilding from main keeps workflow files identical to main, which the
      // job token may push, and tests the latest Forge Web against the new pin.
      if (head) {
        await github.rest.git.updateRef({
          ...repo,
          ref: `heads/${PIN_BRANCH}`,
          sha: commit.sha,
          force: true,
        })
      } else {
        await github.rest.git.createRef({
          ...repo,
          ref: `refs/heads/${PIN_BRANCH}`,
          sha: commit.sha,
        })
      }
      // Pushes made with the job token start no pull_request runs; a dispatched
      // run reports its checks, including the required gate, on the same head.
      await dispatch()
      const truncated = range.total_commits > range.commits.length
      const body = pinBody({
        from: mainPin,
        target,
        mainSha,
        ...(await rangeEntries(github, range.commits)),
        truncated,
      })
      if (pull) {
        await github.rest.pulls.update({ ...repo, pull_number: pull.number, title, body })
        summary.addRaw(`Updated #${pull.number} to ${short(commit.sha)} and started Web CI.`)
      } else {
        const { data: created } = await github.rest.pulls.create({
          ...repo,
          head: PIN_BRANCH,
          base: 'main',
          title,
          body,
        })
        summary.addRaw(`Opened #${created.number} at ${short(commit.sha)} and started Web CI.`)
      }
      break
    }
  }
  await summary.write()
  return decision.action
}
