import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PIN_BRANCH,
  UPDATER,
  ciState,
  clearHeldRuns,
  leylineGeneratedFiles,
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
  gates = {},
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
        getContent: async (args) => ({
          data: content(args) ?? {
            type: 'submodule',
            sha: args.ref === sha('c') ? sha('a') : branchPin,
          },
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
        // `gates` maps a run id to its CI gate job status.
        listJobsForWorkflowRun: async ({ run_id }) => ({
          data: {
            jobs: [
              { name: 'Classify changes', status: 'completed' },
              ...(gates[run_id] ? [{ name: 'CI gate', status: gates[run_id] }] : []),
            ],
          },
        }),
        createWorkflowDispatch: record('dispatch'),
        deleteWorkflowRun: record('deleteRun'),
      },
    },
  }
  return { github, calls }
}

// Stands in for protobufjs, which this job does not install: the descriptor
// carries the renamed proto text.
const NAMESPACE = {
  wotc: {
    nested: { mtgo: { nested: { gre: { nested: { external: { nested: { messaging: {} } } } } } } },
  },
}
const protobuf = {
  parse: (proto) => ({
    root: {
      toJSON: () => ({
        proto,
        nested: structuredClone(NAMESPACE),
      }),
    },
  }),
}

// Leyline sha('b') pins upstream proto sha('7') and renames one placeholder.
const UPSTREAM_PROTO =
  'syntax = "proto3";\nenum SubType {\n\tSubType_None = 0;\n\tPhct469 = 469;\n}\n'
const RENAME_MAP = 's/\\tPhct469 = 469;/\\tMutagen = 469;/\n'
const KEYWORD_TABLE =
  'object KeywordGrpIds {\n    private val table =\n        mapOf(\n            "Haste" to 9,\n        )\n}\n'
const file = (text) => ({
  type: 'file',
  encoding: 'base64',
  content: Buffer.from(text).toString('base64'),
})
function content({ owner, repo, path, ref }) {
  if (owner === 'delebedev' && repo === 'leyline' && ref === sha('b')) {
    if (path === 'proto/upstream') {
      return {
        type: 'submodule',
        sha: sha('7'),
        submodule_git_url: 'https://github.com/upstream/Proto.git',
      }
    }
    if (path === 'proto/rename-map.sed') {
      return file(RENAME_MAP)
    }
    if (path === 'engine/prompts.json') {
      return file(
        JSON.stringify({ ids: { SAC: 42 }, optionalAction: { sacrifice: { recipient: 'SAC' } } }),
      )
    }
    if (path === 'engine/src/main/kotlin/leyline/game/codes/KeywordGrpIds.kt') {
      return file(KEYWORD_TABLE)
    }
  }
  if (owner === 'upstream' && repo === 'Proto' && path === 'messages.proto' && ref === sha('7')) {
    return file(UPSTREAM_PROTO)
  }
  return null
}

test('the descriptor applies the target Leyline rename map to the upstream proto it pins', async () => {
  const { github } = fakeGithub({})
  const [descriptor] = await leylineGeneratedFiles(github, protobuf, sha('b'))
  const { proto } = JSON.parse(descriptor.content)
  assert.equal(proto, UPSTREAM_PROTO.replace('Phct469', 'Mutagen'))
})

test('the granted keyword names come from the target Leyline', async () => {
  const { github } = fakeGithub({})
  const files = await leylineGeneratedFiles(github, protobuf, sha('b'))
  const names = files.find(({ path }) => path.endsWith('granted-keywords.ts'))
  assert.match(names.content, /\[9, 'Haste'\]/)
})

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
  assert.equal(await updatePin(github, context, core, protobuf), 'open')
  const names = calls.map(([name]) => name)
  assert.deepEqual(names, ['createTree', 'createCommit', 'createRef', 'createPull', 'dispatch'])
  assert.deepEqual(calls.at(-1)[1], {
    owner: context.repo.owner,
    repo: context.repo.repo,
    workflow_id: 'web-ci.yml',
    ref: 'automation/leyline-pin',
    inputs: { 'fresh-engine': 'false' },
  })
  const [pin, descriptor, types, prompts, keywords] = calls[0][1].tree
  assert.deepEqual(pin, { path: 'leyline', mode: '160000', type: 'commit', sha: sha('b') })
  assert.equal(descriptor.path, 'client/src/engine/generated/messages.json')
  assert.equal(types.path, 'client/src/engine/generated/gre.ts')
  assert.equal(prompts.path, 'client/src/engine/generated/prompt-catalog.ts')
  assert.match(prompts.content, /SAC: 42/)
  assert.match(prompts.content, /PROMPT_IDS.SAC, .*kind: 'sacrifice', argument: 'recipient'/)
  assert.equal(keywords.path, 'client/src/engine/generated/granted-keywords.ts')
  assert.deepEqual(
    [descriptor, types, prompts, keywords].map(({ path, content }) => ({ path, content })),
    await leylineGeneratedFiles(github, protobuf, sha('b')),
  )
  assert.equal(calls[0][1].tree.length, 5)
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
  assert.equal(await updatePin(github, context, core, protobuf), 'update')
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
  await updatePin(github, context, core, protobuf)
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
  assert.equal(await updatePin(stale.github, context, core, protobuf), 'update')
  assert.equal(stale.calls[2][0], 'updateRef')

  const fresh = fakeGithub({ ...current, runs: finished })
  fresh.github.rest.pulls.list = async () => ({
    data: [{ number: 4, title: 'Pin Leyline main bbbbbbb' }],
  })
  assert.equal(await updatePin(fresh.github, context, core, protobuf), 'current')
  assert.deepEqual(fresh.calls, [])

  const retitled = fakeGithub({ ...current, runs: finished })
  assert.equal(await updatePin(retitled.github, context, core, protobuf), 'current')
  assert.deepEqual(
    retitled.calls.map(([name, args]) => [name, args.title]),
    [['updatePull', 'Pin Leyline main bbbbbbb']],
  )

  // Only dispatched runs count: the pull request's own runs wait for approval.
  for (const [runs, deleted] of [
    [[{ ...finished[0], conclusion: 'cancelled' }], []],
    [
      [
        {
          ...finished[0],
          event: 'pull_request',
          conclusion: 'action_required',
          head_repository: { full_name: 'owner/web' },
        },
      ],
      ['deleteRun'],
    ],
  ]) {
    const redispatch = fakeGithub({ ...current, runs })
    assert.equal(await updatePin(redispatch.github, context, core, protobuf), 'dispatch')
    assert.deepEqual(
      redispatch.calls.map(([name]) => name),
      [...deleted, 'updatePull', 'dispatch'],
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
  assert.equal(await updatePin(github, context, core, protobuf), 'foreign')
  assert.deepEqual(
    calls.map(([name]) => name),
    ['comment'],
  )
  assert.match(calls[0][1].body, /leyline-pin-skip:b{40}/)

  const orphan = fakeGithub({ branch: sha('d'), ahead: [pinCommit, coupled] })
  assert.equal(await updatePin(orphan.github, context, core, protobuf), 'foreign')
  assert.deepEqual(orphan.calls, [])
})

test('nothing changes when main already pins Leyline main', async () => {
  const { github, calls } = fakeGithub({ range: 'identical' })
  assert.equal(await updatePin(github, context, core, protobuf), 'noop')
  assert.deepEqual(calls, [])
})

test('a dispatched Web CI run counts as finished once its gate job completes', async () => {
  const repo = context.repo
  const state = (runs, gates) => ciState(fakeGithub({ runs, gates }).github, repo, sha('d'))
  const running = dispatched({ id: 7, status: 'in_progress', conclusion: null })
  assert.equal(await state([], {}), null)
  assert.equal(await state([running], {}), true)
  assert.equal(await state([running], { 7: 'in_progress' }), true)
  assert.equal(await state([running], { 7: 'completed' }), false)
  const queued = dispatched({ id: 9, status: 'queued', conclusion: null })
  assert.equal(await state([running, queued], { 7: 'completed' }), true)
})

test('any pin run after a finished Web CI gate updates a stale pin and leaves a current one', async () => {
  const running = [dispatched({ id: 7, status: 'in_progress', conclusion: null })]
  const branch = { branch: sha('d'), ahead: [pinCommit], pulls: [{ number: 4 }], runs: running }

  // Leyline main moved while the run tested the old pin.
  const testing = fakeGithub({ ...branch, gates: { 7: 'in_progress' } })
  assert.equal(await updatePin(testing.github, context, core, protobuf), 'wait')
  assert.deepEqual(testing.calls, [])
  const moved = fakeGithub({ ...branch, gates: { 7: 'completed' } })
  assert.equal(await updatePin(moved.github, context, core, protobuf), 'update')
  assert.deepEqual(
    moved.calls.map(([name]) => name),
    ['createTree', 'createCommit', 'updateRef', 'updatePull', 'dispatch'],
  )

  // The pin is current: no new Web CI, so the chain ends.
  const current = fakeGithub({ ...branch, branchPin: sha('b'), gates: { 7: 'completed' } })
  current.github.rest.pulls.list = async () => ({
    data: [{ number: 4, title: 'Pin Leyline main bbbbbbb' }],
  })
  assert.equal(await updatePin(current.github, context, core, protobuf), 'current')
  assert.deepEqual(current.calls, [])
})

test('the pull request runs GitHub holds for approval are deleted; the dispatched runs stay', async () => {
  const held = {
    id: 1,
    event: 'pull_request',
    head_branch: PIN_BRANCH,
    head_repository: { full_name: 'owner/web' },
    conclusion: 'action_required',
  }
  const { github, calls } = fakeGithub({
    runs: [
      held,
      { ...held, id: 2, conclusion: 'success' },
      { ...held, id: 3, head_branch: 'other' },
      dispatched({ id: 4, conclusion: 'action_required' }),
      // A fork's pull request from a branch of the same name.
      { ...held, id: 5, head_repository: { full_name: 'someone/web' } },
    ],
  })
  await clearHeldRuns(github, context.repo, core)
  assert.deepEqual(calls, [['deleteRun', { ...context.repo, run_id: 1 }]])
})

test('a held run that cannot be deleted is logged and the pin update still proceeds', async () => {
  const held = {
    id: 7,
    event: 'pull_request',
    head_branch: PIN_BRANCH,
    head_repository: { full_name: 'owner/web' },
    conclusion: 'action_required',
  }
  const { github, calls } = fakeGithub({ runs: [held] })
  github.rest.actions.deleteWorkflowRun = async () => {
    throw new Error('Not Found')
  }
  const warnings = []
  const logged = { ...core, warning: (message) => warnings.push(message) }
  assert.equal(await updatePin(github, context, logged, protobuf), 'open')
  assert.deepEqual(warnings, ['Could not delete held Web CI run 7: Not Found'])
  assert.deepEqual(
    calls.map(([name]) => name),
    ['createTree', 'createCommit', 'createRef', 'createPull', 'dispatch'],
  )
})
