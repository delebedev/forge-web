// Keeps one pull request that moves the `leyline` submodule to Leyline main, so
// Web CI tests each new Leyline main commit before the release pin bump. The pin
// commit also carries the GRE descriptor and types and the keyword and optional prompt tables regenerated
// from that Leyline.
// The updater owns the pin branch only while the branch holds exactly its own
// single commit on top of main; any other commit makes it leave the branch alone.

import {
  DESCRIPTOR_PATH,
  RENAME_MAP,
  UPSTREAM_PROTO_DIR,
  UPSTREAM_PROTO_FILE,
  generatedFiles,
} from '../../client/tools/gre-descriptor.mjs'
import { GRANTED_KEYWORDS_PATH, KEYWORD_TABLE } from '../../client/tools/granted-keywords.mjs'
import { OPTIONAL_CATALOG, OPTIONAL_PROMPTS_PATH } from '../../client/tools/optional-prompts.mjs'
import { TYPES_PATH } from '../../client/tools/gre-types.mjs'

export const PIN_BRANCH = 'automation/leyline-pin'
export const UPDATER = 'github-actions[bot]'
export const LEYLINE = { owner: 'delebedev', repo: 'leyline' }
const CI_WORKFLOW = 'web-ci.yml'
const SKIP_MARKER = 'leyline-pin-skip'

export const short = (sha) => sha.slice(0, 7)

async function fileAt(github, repo, path, ref) {
  const { data } = await github.rest.repos.getContent({ ...repo, path, ref })
  if (data.type !== 'file' || data.encoding !== 'base64') {
    throw new Error(`${repo.owner}/${repo.repo} ${path} at ${ref} is not a readable file`)
  }
  return Buffer.from(data.content, 'base64').toString('utf8')
}

// The generated files for Leyline `target`, as `gre:proto` writes them locally: its rename map
// applied to the upstream proto its `proto/upstream` submodule pins, and its keyword and optional prompt tables.
export async function leylineGeneratedFiles(github, protobuf, target) {
  const { data: upstream } = await github.rest.repos.getContent({
    ...LEYLINE,
    path: UPSTREAM_PROTO_DIR,
    ref: target,
  })
  const source = upstream.submodule_git_url?.match(/github\.com[/:]([^/]+)\/(.+?)(?:\.git)?$/)
  if (upstream.type !== 'submodule' || !source) {
    throw new Error(`Leyline ${UPSTREAM_PROTO_DIR} at ${target} is not a GitHub submodule`)
  }
  const [upstreamProto, renameMap, keywordTable, optionalCatalog] = await Promise.all([
    fileAt(github, { owner: source[1], repo: source[2] }, UPSTREAM_PROTO_FILE, upstream.sha),
    fileAt(github, LEYLINE, RENAME_MAP, target),
    fileAt(github, LEYLINE, KEYWORD_TABLE, target),
    fileAt(github, LEYLINE, OPTIONAL_CATALOG, target),
  ])
  return generatedFiles(protobuf, { upstreamProto, renameMap, keywordTable, optionalCatalog })
}

export function pinTitle(target) {
  return `Pin Leyline main ${short(target)}`
}

// `ahead` lists the pin branch commits that are not on main. GitHub may record
// itself as the committer of a commit the job token created through the API.
export function updaterOwns(ahead) {
  return (
    ahead.length <= 1 &&
    ahead.every(
      (commit) =>
        commit.author?.login === UPDATER &&
        [UPDATER, 'web-flow'].includes(commit.committer?.login) &&
        commit.commit.message.startsWith('Pin Leyline main '),
    )
  )
}

// `range` is the Leyline compare status from main's pin to Leyline main.
// `fresh`: the branch already pins the target on current main.
// `ciActive`: null when the head has no live or finished Web CI run.
export function plan({ range, pull, owned, fresh, ciActive }) {
  if (range === 'identical' || range === 'behind') {
    return pull && owned ? 'close' : 'noop'
  }
  if (range !== 'ahead') {
    return 'diverged'
  }
  if (!owned) {
    return 'foreign'
  }
  if (!pull) {
    return 'open'
  }
  if (fresh) {
    return ciActive === null ? 'dispatch' : 'current'
  }
  return ciActive ? 'wait' : 'update'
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
    `Brings Forge Web to Leyline main \`${short(target)}\` from \`${short(from)}\`, with the GRE descriptor and types (\`${DESCRIPTOR_PATH}\`, \`${TYPES_PATH}\`) and the keyword and optional prompt tables (\`${GRANTED_KEYWORDS_PATH}\`, \`${OPTIONAL_PROMPTS_PATH}\`) regenerated from that Leyline. Leyline changes in this range:`,
    '',
    ...(changes.length ? changes : ['- No commits found in the range.']),
    '',
    `Full range: https://github.com/${LEYLINE.owner}/${LEYLINE.repo}/compare/${from}...${target}`,
    '',
    '## Evidence',
    '',
    `- Claim: Web CI on this head runs Forge Web main \`${short(mainSha)}\` against Leyline \`${short(target)}\`.`,
    '- Regression: the regressions are in the Leyline pull requests above; this change only moves the pin and regenerates those files from it.',
    `- Heads: Browser runtime CI on this pull request runs Leyline \`${target}\`.`,
    '- Not verified: Web desktop play at this exact pin.',
    '',
    '## Review focus',
    '',
    'The Leyline pin workflow rebuilds this branch from main whenever Leyline main or Forge Web main moves.',
    'A commit pushed by anyone else stops those updates until this pull request merges, or closes and its branch is deleted.',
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

const GATE_JOB = 'CI gate'

// A run whose gate has finished has tested the head; only its report and the
// job that starts this workflow again remain.
async function gateFinished(github, repo, run) {
  const { data } = await github.rest.actions.listJobsForWorkflowRun({
    ...repo,
    run_id: run.id,
    filter: 'latest',
    per_page: 100,
  })
  return data.jobs.some((job) => job.name === GATE_JOB && job.status === 'completed')
}

// null: no dispatched Web CI run that was not cancelled exists for the sha; true: one is
// still before its gate. The pull request's own runs wait for approval and never test it.
export async function ciState(github, repo, sha) {
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: CI_WORKFLOW,
    head_sha: sha,
    per_page: 20,
  })
  const runs = data.workflow_runs.filter(
    (run) =>
      run.head_sha === sha &&
      run.event === 'workflow_dispatch' &&
      run.head_branch === PIN_BRANCH &&
      run.conclusion !== 'cancelled',
  )
  if (!runs.length) {
    return null
  }
  for (const run of runs) {
    if (run.status !== 'completed' && !(await gateFinished(github, repo, run))) {
      return true
    }
  }
  return false
}

// The pin branch's commits come from this workflow's token, so GitHub holds the pull request's own
// Web CI runs for approval; they never run a job, and the dispatched run tests the commit and sets
// its CI gate. Deleting them keeps the approval queue empty.
// A fork's pull request can hold a run on a branch of the same name; only this repository's are
// deleted. A failed delete (a run already gone, say) is logged and never stops the pin update.
export async function clearHeldRuns(github, repo, core) {
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: CI_WORKFLOW,
    branch: PIN_BRANCH,
    event: 'pull_request',
    per_page: 100,
  })
  const held = data.workflow_runs.filter(
    (run) =>
      run.event === 'pull_request' &&
      run.head_branch === PIN_BRANCH &&
      run.head_repository?.full_name === `${repo.owner}/${repo.repo}` &&
      run.conclusion === 'action_required',
  )
  for (const run of held) {
    try {
      await github.rest.actions.deleteWorkflowRun({ ...repo, run_id: run.id })
    } catch (error) {
      core.warning(`Could not delete held Web CI run ${run.id}: ${error.message}`)
    }
  }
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

// `protobuf` is the protobufjs module used to regenerate the descriptor.
export async function updatePin(github, context, core, protobuf) {
  const repo = context.repo
  await clearHeldRuns(github, repo, core)
  const { data: main } = await github.rest.repos.getBranch({ ...repo, branch: 'main' })
  const mainSha = main.commit.sha
  const mainPin = await pinAt(github, repo, mainSha)
  const { data: leylineMain } = await github.rest.repos.getBranch({ ...LEYLINE, branch: 'main' })
  const target = leylineMain.commit.sha

  const { data: range } = await github.rest.repos.compareCommitsWithBasehead({
    ...LEYLINE,
    basehead: `${mainPin}...${target}`,
    per_page: 100,
  })
  let head = await branchHead(github, repo)
  const { data: openPulls } = await github.rest.pulls.list({
    ...repo,
    head: `${repo.owner}:${PIN_BRANCH}`,
    base: 'main',
    state: 'open',
  })
  const pull = openPulls[0] ?? null
  let owned = true
  let fresh = false
  let ciActive = null
  if (head) {
    const { data } = await github.rest.repos.compareCommitsWithBasehead({
      ...repo,
      basehead: `${mainSha}...${head}`,
    })
    owned = updaterOwns(data.commits)
    fresh = owned && data.behind_by === 0 && (await pinAt(github, repo, head)) === target
    ciActive = await ciState(github, repo, head)
  }

  const action = plan({ range: range.status, pull, owned, fresh, ciActive })
  core.info(`Decision: ${action}`)
  const summary = core.summary
    .addHeading('Leyline pin')
    .addList([
      `Forge Web main ${short(mainSha)} pins Leyline ${short(mainPin)}`,
      `Leyline main ${short(target)} (${range.status}, ${range.ahead_by} ahead)`,
      `Pin branch ${head ? short(head) : 'absent'}, ${owned ? 'updater-owned' : 'has other commits'}${fresh ? ', current' : ''}`,
      `Decision: ${action}`,
    ])
  const title = pinTitle(target)
  const body = async () =>
    pinBody({
      from: mainPin,
      target,
      mainSha,
      ...(await rangeEntries(github, range.commits)),
      truncated: range.total_commits > range.commits.length,
    })
  // A run that failed after moving the branch leaves the previous title and range.
  const refresh = async () => {
    if (pull.title !== title) {
      await github.rest.pulls.update({
        ...repo,
        pull_number: pull.number,
        title,
        body: await body(),
      })
    }
  }
  const dispatch = () =>
    github.rest.actions.createWorkflowDispatch({
      ...repo,
      workflow_id: CI_WORKFLOW,
      ref: PIN_BRANCH,
      // The engine cache key covers the Leyline and Forge pins, so a new pin builds fresh by its key
      // alone; a rebuild on a newer Forge Web main with the same pin reuses that build and gate.
      inputs: { 'fresh-engine': 'false' },
    })
  // Rebuilding from main keeps workflow files identical to main, which the job
  // token may push, and tests the latest Forge Web against the new pin.
  const rebuild = async () => {
    const generated = await leylineGeneratedFiles(github, protobuf, target)
    const { data: tree } = await github.rest.git.createTree({
      ...repo,
      base_tree: main.commit.commit.tree.sha,
      tree: [
        { path: 'leyline', mode: '160000', type: 'commit', sha: target },
        ...generated.map(({ path, content }) => ({ path, mode: '100644', type: 'blob', content })),
      ],
    })
    const { data: commit } = await github.rest.git.createCommit({
      ...repo,
      message: `${title}\n\nLeyline ${target}.`,
      tree: tree.sha,
      parents: [mainSha],
    })
    if (head) {
      // Compare-and-swap: a commit pushed since `head` was read keeps the branch.
      const { data: repository } = await github.rest.repos.get(repo)
      try {
        await github.graphql(
          `mutation($repositoryId: ID!, $name: GitRefname!, $before: GitObjectID!, $after: GitObjectID!) {
            updateRefs(input: { repositoryId: $repositoryId, refUpdates: [{ name: $name, beforeOid: $before, afterOid: $after, force: true }] }) { clientMutationId }
          }`,
          {
            repositoryId: repository.node_id,
            name: `refs/heads/${PIN_BRANCH}`,
            before: head,
            after: commit.sha,
          },
        )
      } catch (error) {
        if ((await branchHead(github, repo)) !== head) {
          return false
        }
        throw error
      }
    } else {
      await github.rest.git.createRef({ ...repo, ref: `refs/heads/${PIN_BRANCH}`, sha: commit.sha })
    }
    head = commit.sha
    ciActive = null
    return true
  }

  switch (action) {
    case 'noop':
      summary.addRaw('Main already pins Leyline main or a later commit.')
      break
    case 'close':
      await github.rest.issues.createComment({
        ...repo,
        issue_number: pull.number,
        body: `Main already pins Leyline \`${short(mainPin)}\`, which includes Leyline main \`${short(target)}\`. Closing this pin pull request.`,
      })
      await github.rest.pulls.update({ ...repo, pull_number: pull.number, state: 'closed' })
      summary.addRaw(`Closed #${pull.number}.`)
      break
    case 'diverged':
      core.warning(
        `Main pins Leyline ${short(mainPin)}, which is not on Leyline main. Move the pin to a Leyline main commit by hand to resume.`,
      )
      if (pull && owned) {
        await github.rest.issues.createComment({
          ...repo,
          issue_number: pull.number,
          body: `Main now pins Leyline \`${short(mainPin)}\`, which is not on Leyline main. Closing this pin pull request; the workflow opens a new one once main pins a Leyline main commit.`,
        })
        await github.rest.pulls.update({ ...repo, pull_number: pull.number, state: 'closed' })
      }
      break
    case 'foreign':
      if (pull) {
        await commentOnce(
          github,
          repo,
          pull.number,
          target,
          `Leyline main moved to \`${short(target)}\`, but this branch has commits from someone other than the pin workflow, so the workflow left it alone. Move the pin yourself, or merge this pull request (or close it and delete the branch) to let the workflow continue.`,
        )
        summary.addRaw(`Skipped #${pull.number}: the pin branch has other commits.`)
      } else {
        core.warning(
          `${PIN_BRANCH} has commits from someone else and no open pull request. Delete the branch to resume.`,
        )
      }
      break
    case 'current':
      await refresh()
      summary.addRaw(
        `#${pull.number} already pins ${short(target)} on current main and has Web CI.`,
      )
      break
    case 'wait':
      summary.addRaw(
        `Web CI on ${short(head)} has not finished its gate; that run starts this workflow again to move the pin.`,
      )
      break
    case 'dispatch':
      await refresh()
      await dispatch()
      summary.addRaw(`Started Web CI on ${short(head)}.`)
      break
    case 'open':
    case 'update': {
      if (!fresh && !(await rebuild())) {
        summary.addRaw(`${PIN_BRANCH} moved while this run rebuilt it; the next run decides again.`)
        break
      }
      let number = pull?.number
      if (pull) {
        await github.rest.pulls.update({ ...repo, pull_number: number, title, body: await body() })
      } else {
        // Opening before dispatching keeps a failed creation from restarting Web CI on every poll.
        const created = await github.rest.pulls
          .create({ ...repo, head: PIN_BRANCH, base: 'main', title, body: await body() })
          .catch((error) => {
            if (error.status === 403) {
              error.message = `${error.message} Enable "Allow GitHub Actions to create and approve pull requests" under Settings > Actions > General.`
            }
            throw error
          })
        number = created.data.number
      }
      // Pushes made with the job token start no pull_request runs; a dispatched
      // run reports its checks, including the required gate, on the same head.
      if (ciActive === null) {
        await dispatch()
      }
      summary.addRaw(`${pull ? 'Updated' : 'Opened'} #${number} at ${short(head)}.`)
      break
    }
  }
  await summary.write()
  return action
}
