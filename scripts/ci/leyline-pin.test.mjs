import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PIN_BRANCH,
  UPDATER,
  ciState,
  finishedRun,
  pinBody,
  plan,
  rangeEntries,
  updatePin,
  updaterOwns,
} from './leyline-pin.mjs'

const sha = (c) => c.repeat(40)
const pinCommit = {
  author: { login: UPDATER },
  committer: { login: UPDATER },
  commit: { message: 'Pin Leyline main 1234567\n\nLeyline x.' },
}

test('the updater owns only a branch holding its own single pin commit', () => {
  assert.equal(updaterOwns([]), true)
  assert.equal(updaterOwns([pinCommit]), true)
  assert.equal(updaterOwns([pinCommit, pinCommit]), false)
  assert.equal(updaterOwns([{ ...pinCommit, author: { login: 'someone' } }]), false)
  assert.equal(updaterOwns([{ ...pinCommit, committer: { login: 'someone' } }]), false)
  assert.equal(updaterOwns([{ ...pinCommit, commit: { message: 'Fix token help' } }]), false)
})

test('plan moves the pin only when Leyline main is ahead and the branch is the updater’s', () => {
  const base = { range: 'ahead', pull: { number: 1 }, owned: true, fresh: false, ciActive: false }
  assert.equal(plan({ ...base, range: 'identical', pull: null }), 'noop')
  assert.equal(plan({ ...base, range: 'behind' }), 'close')
  assert.equal(plan({ ...base, range: 'identical', owned: false }), 'noop')
  assert.equal(plan({ ...base, range: 'diverged' }), 'diverged')
  assert.equal(plan({ ...base, pull: null }), 'open')
  assert.equal(plan({ ...base, pull: null, owned: false }), 'foreign')
  assert.equal(plan({ ...base, owned: false }), 'foreign')
  assert.equal(plan(base), 'update')
  assert.equal(plan({ ...base, ciActive: true }), 'wait')
  assert.equal(plan({ ...base, fresh: true }), 'current')
  assert.equal(plan({ ...base, fresh: true, ciActive: null }), 'dispatch')
})

test('range entries group commits by merged Leyline pull request', async () => {
  const pulls = {
    [sha('1')]: [
      { number: 917, title: 'Keyword declarations', merged_at: 'x', base: { ref: 'main' } },
    ],
    [sha('2')]: [
      { number: 917, title: 'Keyword declarations', merged_at: 'x', base: { ref: 'main' } },
    ],
    [sha('3')]: [{ number: 900, title: 'Unmerged', merged_at: null, base: { ref: 'main' } }],
  }
  const github = {
    rest: {
      repos: {
        listPullRequestsAssociatedWithCommit: async ({ commit_sha }) => ({
          data: pulls[commit_sha],
        }),
      },
    },
  }
  const commits = ['1', '2', '3'].map((c) => ({
    sha: sha(c),
    commit: { message: `Subject ${c}\n\nbody` },
  }))
  const entries = await rangeEntries(github, commits)
  assert.deepEqual(entries.pulls, [{ number: 917, title: 'Keyword declarations' }])
  assert.deepEqual(entries.direct, [{ sha: sha('3'), subject: 'Subject 3' }])
  const body = pinBody({
    from: sha('a'),
    target: sha('b'),
    mainSha: sha('c'),
    ...entries,
    truncated: false,
  })
  assert.match(body, /^## What changes/)
  assert.match(body, /- delebedev\/leyline#917 Keyword declarations/)
  assert.match(body, /- `3333333` Subject 3/)
  assert.match(body, /## Evidence\n\n- Claim:/)
})

const dispatched = (run) => ({
  head_sha: sha('d'),
  event: 'workflow_dispatch',
  head_branch: PIN_BRANCH,
  ...run,
})

function fakeGithub({
  branch = null,
  ahead = [],
  behind = 0,
  pulls = [],
  branchPin = sha('a'),
  runs = [],
  range = 'ahead',
  movedTo = null,
}) {
  const calls = []
  const record =
    (name, result = {}) =>
    async (args) => {
      calls.push([name, args])
      return { data: typeof result === 'function' ? result(args) : result }
    }
  let head = branch
  const github = {
    paginate: async () => [],
    // updateRefs fails when the branch is no longer at beforeOid.
    graphql: async (query, variables) => {
      if (movedTo) {
        head = movedTo
        throw new Error('ref update rejected')
      }
      calls.push(['updateRef', variables])
      return {}
    },
    rest: {
      repos: {
        // Forge Web main is sha('c') pinning sha('a'); Leyline main is sha('b').
        getBranch: async ({ owner }) => ({
          data: {
            commit: {
              sha: owner === 'owner' ? sha('c') : sha('b'),
              commit: { tree: { sha: sha('t') } },
            },
          },
        }),
        getContent: async ({ ref }) => ({
          data: { type: 'submodule', sha: ref === sha('c') ? sha('a') : branchPin },
        }),
        compareCommitsWithBasehead: async ({ basehead }) => ({
          data: basehead.startsWith(sha('c'))
            ? { commits: ahead, behind_by: behind }
            : {
                status: range,
                ahead_by: 1,
                total_commits: 1,
                commits: [{ sha: sha('b'), commit: { message: 'Leyline change' } }],
              },
        }),
        listPullRequestsAssociatedWithCommit: async () => ({ data: [] }),
        get: async () => ({ data: { node_id: 'R_web' } }),
      },
      git: {
        getRef: async () => {
          if (!head) {
            throw Object.assign(new Error('missing'), { status: 404 })
          }
          return { data: { object: { sha: head } } }
        },
        createTree: record('createTree', { sha: sha('e') }),
        createCommit: record('createCommit', { sha: sha('f') }),
        createRef: record('createRef'),
      },
      pulls: {
        list: async () => ({ data: pulls }),
        create: record('createPull', { number: 5 }),
        update: record('updatePull'),
      },
      issues: { createComment: record('comment'), listComments: async () => ({ data: [] }) },
      actions: {
        listWorkflowRuns: async () => ({ data: { workflow_runs: runs } }),
        createWorkflowDispatch: record('dispatch'),
      },
    },
  }
  return { github, calls }
}

const context = { repo: { owner: 'owner', repo: 'web' } }
const core = {
  info: () => {},
  warning: () => {},
  summary: {
    addHeading: () => core.summary,
    addList: () => core.summary,
    addRaw: () => core.summary,
    write: async () => {},
  },
}

test('a newer Leyline main opens one pull request from a fresh pin commit and dispatches Web CI', async () => {
  const { github, calls } = fakeGithub({})
  assert.equal(await updatePin(github, context, core), 'open')
  const names = calls.map(([name]) => name)
  assert.deepEqual(names, ['createTree', 'createCommit', 'createRef', 'createPull', 'dispatch'])
  assert.deepEqual(calls[0][1].tree, [
    { path: 'leyline', mode: '160000', type: 'commit', sha: sha('b') },
  ])
  assert.deepEqual(calls[1][1].parents, [sha('c')])
  assert.equal(calls[3][1].title, 'Pin Leyline main bbbbbbb')
  assert.equal(calls[4][1].ref, PIN_BRANCH)
})

test('an updater-owned pin pull request is rebuilt in place', async () => {
  const { github, calls } = fakeGithub({
    branch: sha('d'),
    ahead: [pinCommit],
    pulls: [{ number: 4 }],
    runs: [dispatched({ status: 'completed' })],
  })
  assert.equal(await updatePin(github, context, core), 'update')
  assert.deepEqual(
    calls.map(([name]) => name),
    ['createTree', 'createCommit', 'updateRef', 'updatePull', 'dispatch'],
  )
  assert.deepEqual(calls[2][1], {
    repositoryId: 'R_web',
    name: `refs/heads/${PIN_BRANCH}`,
    before: sha('d'),
    after: sha('f'),
  })
  assert.equal(calls[3][1].pull_number, 4)
})

test('a commit pushed while the pin is rebuilt keeps the branch and stops the run', async () => {
  const { github, calls } = fakeGithub({
    branch: sha('d'),
    ahead: [pinCommit],
    pulls: [{ number: 4 }],
    runs: [dispatched({ status: 'completed' })],
    movedTo: sha('9'),
  })
  await updatePin(github, context, core)
  assert.deepEqual(
    calls.map(([name]) => name),
    ['createTree', 'createCommit'],
  )
})

test('a newer Forge Web main rebuilds a pin pull request whose Leyline pin is current', async () => {
  const webFlow = { ...pinCommit, committer: { login: 'web-flow' } }
  const current = {
    branch: sha('d'),
    ahead: [webFlow],
    pulls: [{ number: 4 }],
    branchPin: sha('b'),
  }
  const finished = [dispatched({ status: 'completed', conclusion: 'success' })]
  const stale = fakeGithub({ ...current, behind: 2, runs: finished })
  assert.equal(await updatePin(stale.github, context, core), 'update')
  assert.equal(stale.calls[2][0], 'updateRef')

  const fresh = fakeGithub({ ...current, runs: finished })
  fresh.github.rest.pulls.list = async () => ({
    data: [{ number: 4, title: 'Pin Leyline main bbbbbbb' }],
  })
  assert.equal(await updatePin(fresh.github, context, core), 'current')
  assert.deepEqual(fresh.calls, [])

  const retitled = fakeGithub({ ...current, runs: finished })
  assert.equal(await updatePin(retitled.github, context, core), 'current')
  assert.deepEqual(
    retitled.calls.map(([name, args]) => [name, args.title]),
    [['updatePull', 'Pin Leyline main bbbbbbb']],
  )

  // Only dispatched runs count: the pull request's own runs wait for approval.
  for (const runs of [
    [{ ...finished[0], conclusion: 'cancelled' }],
    [{ ...finished[0], event: 'pull_request', conclusion: 'action_required' }],
  ]) {
    const redispatch = fakeGithub({ ...current, runs })
    assert.equal(await updatePin(redispatch.github, context, core), 'dispatch')
    assert.deepEqual(
      redispatch.calls.map(([name]) => name),
      ['updatePull', 'dispatch'],
    )
  }
})

test('a pin branch with someone else’s commit is left alone with one comment', async () => {
  const coupled = { ...pinCommit, author: { login: 'someone' }, committer: { login: 'someone' } }
  const { github, calls } = fakeGithub({
    branch: sha('d'),
    ahead: [pinCommit, coupled],
    pulls: [{ number: 4 }],
  })
  assert.equal(await updatePin(github, context, core), 'foreign')
  assert.deepEqual(
    calls.map(([name]) => name),
    ['comment'],
  )
  assert.match(calls[0][1].body, /leyline-pin-skip:b{40}/)

  const orphan = fakeGithub({ branch: sha('d'), ahead: [pinCommit, coupled] })
  assert.equal(await updatePin(orphan.github, context, core), 'foreign')
  assert.deepEqual(orphan.calls, [])
})

test('nothing changes when main already pins Leyline main', async () => {
  const { github, calls } = fakeGithub({ range: 'identical' })
  assert.equal(await updatePin(github, context, core), 'noop')
  assert.deepEqual(calls, [])
})

test('the Web CI run that dispatched the pin workflow counts as finished', async () => {
  assert.equal(finishedRun({}), null)
  assert.equal(finishedRun({ payload: { inputs: { finished_run: '' } } }), null)
  assert.equal(finishedRun({ payload: { inputs: { finished_run: 'abc' } } }), null)
  assert.equal(finishedRun({ payload: { inputs: { finished_run: '1234' } } }), 1234)

  const { github } = fakeGithub({ runs: [dispatched({ id: 7, status: 'in_progress' })] })
  const repo = context.repo
  assert.equal(await ciState(github, repo, sha('d')), true)
  assert.equal(await ciState(github, repo, sha('d'), 7), false)
  assert.equal(await ciState(github, repo, sha('d'), 8), true)
  github.rest.actions.listWorkflowRuns = async () => ({
    data: {
      workflow_runs: [
        dispatched({ id: 7, status: 'in_progress' }),
        dispatched({ id: 9, status: 'queued' }),
      ],
    },
  })
  assert.equal(await ciState(github, repo, sha('d'), 7), true)
})

test('a pin run started by a finished Web CI gate updates a stale pin and leaves a current one', async () => {
  const chained = { ...context, payload: { inputs: { finished_run: '7' } } }
  const running = [dispatched({ id: 7, status: 'in_progress', conclusion: null })]
  const branch = { branch: sha('d'), ahead: [pinCommit], pulls: [{ number: 4 }], runs: running }

  // Leyline main moved while the run tested the old pin.
  const stale = fakeGithub(branch)
  assert.equal(await updatePin(stale.github, context, core), 'wait')
  assert.deepEqual(stale.calls, [])
  const moved = fakeGithub(branch)
  assert.equal(await updatePin(moved.github, chained, core), 'update')
  assert.deepEqual(
    moved.calls.map(([name]) => name),
    ['createTree', 'createCommit', 'updateRef', 'updatePull', 'dispatch'],
  )

  // The pin is current: no new Web CI, so the chain ends.
  const current = fakeGithub({ ...branch, branchPin: sha('b') })
  current.github.rest.pulls.list = async () => ({
    data: [{ number: 4, title: 'Pin Leyline main bbbbbbb' }],
  })
  assert.equal(await updatePin(current.github, chained, core), 'current')
  assert.deepEqual(current.calls, [])

  // Another dispatched run on the same head still runs; its own gate chains again.
  const other = fakeGithub({
    ...branch,
    runs: [...running, dispatched({ id: 8, status: 'queued', conclusion: null })],
  })
  assert.equal(await updatePin(other.github, chained, core), 'wait')
  assert.deepEqual(other.calls, [])
})
