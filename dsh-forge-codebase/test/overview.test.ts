import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestReviews, reviewerCandidates, setAutoMerge, updateBranch } from '../src/overview.ts'
import type { Bytedcli, CliResult } from '../src/bytedcli.ts'
import type { ChangeRequestRef } from '@deepseek-ai/dsh-experimental-forge/types'

const ref: ChangeRequestRef = {
  repository: { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' }, number: 42,
}
function ok<T>(value: unknown): CliResult<T> { return { ok: true, value: value as T } }

function fixture(overrides: Record<string, unknown> = {}, versionOverrides: Record<string, unknown> = {}) {
  const calls: string[][] = []
  const rawCalls: string[][] = []
  const cli: Bytedcli = {
    json: async <T>(args: readonly string[], _signal: AbortSignal): Promise<CliResult<T>> => {
      calls.push([...args])
      if (args[2] === 'get' && args[1] === 'mr') return ok({ merge_request: {
        Id: 'mr-42', TargetRepoId: 'repo-1', SourceRepoId: 'repo-1', SourceBranchName: 'feature', TargetBranchName: 'main',
        Status: 'open', CreatedBy: { Username: 'alice' }, CurrentUser: { CanUpdate: true },
        AutoMerge: true, ...overrides,
      }, version: { SourceCommitId: 'head-1', BaseCommitId: 'base-1', ...versionOverrides } })
      if (args.includes('suggest')) return ok({ suggested_reviewers: [{ username: 'bob' }, { username: 'alice' }] })
      if (args[1] === 'user' && args[2] === 'get') return ok({ User: { Username: 'bob', AvatarURL: null, DisplayName: { Content: 'Bob' } } })
      return ok({ success: true })
    },
    raw: async <T>(args: readonly string[], _signal: AbortSignal): Promise<CliResult<T>> => {
      rawCalls.push([...args])
      if (args[0] === 'ListSuggestedReviewers') return ok({ Result: { SuggestedReviewers: [
        { User: { Username: 'bob', DisplayName: { Content: 'Bob' }, AvatarURL: null } },
        { User: { Username: 'alice' } },
      ] } })
      if (args[0] === 'ListRepoMembers') return ok({ Result: { Members: [], PageNumber: 1, PageSize: 20, TotalCount: 0 } })
      throw new Error(`unexpected raw command: ${args.join(' ')}`)
    },
  }
  return { cli, calls, rawCalls }
}

test('review requests add only user and bot accounts', async () => {
  const { cli, calls } = fixture()
  assert.equal(await requestReviews(cli, ref, { reviewers: [
    { kind: 'user', login: 'bob' }, { kind: 'bot', login: 'robot' }, { kind: 'user', login: 'bob' },
  ] }, new AbortController().signal), undefined)
  assert.deepEqual(calls[0]?.slice(2), [
    'reviewer', 'update', 'https://code.byted.org/team/app/merge_requests/42', '-R', 'team/app', '--add', 'bob', '--add', 'robot',
  ])
  assert.equal((await requestReviews(cli, ref, { reviewers: [{ kind: 'team', login: 'team/code' }] }, new AbortController().signal))?.code, 'failed')
  assert.equal(calls.length, 1)
})

test('reviewer candidates combine suggestions and an exact profile without the author', async () => {
  const { cli, rawCalls } = fixture()
  const candidates = await reviewerCandidates(cli, ref, 'bob', new AbortController().signal)
  assert.ok(Array.isArray(candidates))
  assert.deepEqual(candidates, [{ login: 'bob', name: 'Bob', avatarUrl: null, suggested: true }])
  assert.deepEqual(rawCalls[0], ['ListSuggestedReviewers', '-f', 'RepoId=repo-1', '-F', 'Number=42'])
  assert.deepEqual(rawCalls[1], [
    'ListRepoMembers', '-f', 'RepoId=repo-1', '-f', 'Query=bob', '-f', 'IdentityType=user',
    '-F', 'Selector={"User":true}', '-F', 'PageNumber=1', '-F', 'PageSize=20',
  ])
})

test('reviewer candidates preserve suggestion order while enriching members and exact profiles', async () => {
  const { cli, rawCalls } = fixture()
  cli.raw = async <T>(args: readonly string[]): Promise<CliResult<T>> => {
    rawCalls.push([...args])
    if (args[0] === 'ListSuggestedReviewers') return ok({ Result: { SuggestedReviewers: [
      { User: { Username: 'bob', DisplayName: { Content: 'Bob Suggested' }, AvatarURL: 'suggested-avatar' } },
    ] } })
    if (args[0] === 'ListRepoMembers') return ok({ Result: {
      Members: [
        { Identity: { User: { Username: 'bobby', DisplayName: { Content: 'Bobby Member' }, AvatarURL: 'member-avatar' } } },
        { Identity: { User: { Username: 'bob' } } },
      ],
      PageNumber: 1, PageSize: 20, TotalCount: 2,
    } })
    throw new Error('unexpected raw command')
  }
  cli.json = async <T>(args: readonly string[]): Promise<CliResult<T>> => {
    if (args[1] === 'mr' && args[2] === 'get') return ok({ merge_request: {
      Id: 'mr-42', TargetRepoId: 'repo-1', SourceRepoId: 'repo-1', SourceBranchName: 'feature', TargetBranchName: 'main',
      Status: 'open', CreatedBy: { Username: 'alice' },
    }, version: { SourceCommitId: 'head-1', BaseCommitId: 'base-1' } })
    if (args[1] === 'user' && args[2] === 'get') return ok({ User: {
      Username: 'outside.b', DisplayName: { Content: 'Outside Exact' }, AvatarURL: 'exact-avatar',
    } })
    throw new Error('unexpected json command')
  }
  const candidates = await reviewerCandidates(cli, ref, 'b', new AbortController().signal)
  assert.deepEqual(candidates, [
    { login: 'bob', name: 'Bob Suggested', avatarUrl: 'suggested-avatar', suggested: true },
    { login: 'bobby', name: 'Bobby Member', avatarUrl: 'member-avatar', suggested: false },
    { login: 'outside.b', name: 'Outside Exact', avatarUrl: 'exact-avatar', suggested: false },
  ])
})

test('reviewer candidates paginate member searches and cap unique results at twenty', async () => {
  const { cli } = fixture()
  const requestedPages: number[] = []
  const user = (suffix: number) => ({ Username: `user${String(suffix).padStart(2, '0')}`, DisplayName: { Content: `User ${suffix}` } })
  cli.raw = async <T>(args: readonly string[]): Promise<CliResult<T>> => {
    if (args[0] === 'ListSuggestedReviewers') return ok({ Result: { SuggestedReviewers: [{ User: user(0) }] } })
    if (args[0] !== 'ListRepoMembers') throw new Error('unexpected raw command')
    const pageArgument = args.find(argument => argument.startsWith('PageNumber='))!
    const requestedPage = Number(pageArgument.replace('PageNumber=', ''))
    requestedPages.push(requestedPage)
    if (requestedPage === 1) return ok({ Result: {
      Members: [user(0), { Username: 'alice' }, ...Array.from({ length: 18 }, (_, index) => user(index + 1))]
        .map(value => ({ Identity: { User: value } })),
      PageNumber: 1, PageSize: 20, TotalCount: 22,
    } })
    if (requestedPage === 2) return ok({ Result: {
      Members: [user(19), user(20)].map(value => ({ Identity: { User: value } })),
      PageNumber: 2, PageSize: 20, TotalCount: 22,
    } })
    throw new Error(`unexpected page: ${requestedPage}`)
  }
  const candidates = await reviewerCandidates(cli, ref, 'user', new AbortController().signal)
  assert.ok(Array.isArray(candidates))
  assert.equal(candidates.length, 20)
  assert.equal(candidates[0]?.suggested, true)
  assert.deepEqual(candidates.map(candidate => candidate.login), Array.from({ length: 20 }, (_, index) => `user${String(index).padStart(2, '0')}`))
  assert.deepEqual(requestedPages, [1, 2])
})

test('reviewer candidates reject inconsistent member pages and propagate raw failures', async () => {
  const { cli } = fixture()
  cli.raw = async <T>(args: readonly string[]): Promise<CliResult<T>> => {
    if (args[0] === 'ListSuggestedReviewers') return ok({ Result: { SuggestedReviewers: [] } })
    if (args[0] === 'ListRepoMembers') return ok({ Result: { Members: [], PageNumber: 2, PageSize: 20, TotalCount: 0 } })
    throw new Error('unexpected raw command')
  }
  assert.deepEqual(await reviewerCandidates(cli, ref, 'bob', new AbortController().signal), {
    code: 'unavailable', message: 'Codebase returned an inconsistent repository member page',
  })

  cli.raw = async <T>(): Promise<CliResult<T>> => ({ ok: false, failure: { code: 'unavailable', message: 'member service unavailable', unknown: false } })
  assert.deepEqual(await reviewerCandidates(cli, ref, 'bob', new AbortController().signal), {
    code: 'unavailable', message: 'member service unavailable',
  })
})

test('reviewer candidates keep caller cancellation unchanged', async () => {
  const { cli } = fixture()
  const controller = new AbortController()
  controller.abort(new Error('cancel reviewer lookup'))
  cli.raw = async () => { throw controller.signal.reason }
  await assert.rejects(reviewerCandidates(cli, ref, 'bob', controller.signal), /cancel reviewer lookup/)
})

test('updateBranch binds rebases to the same-repository current head', async () => {
  const { cli, calls } = fixture()
  assert.equal(await updateBranch(cli, ref, { method: 'rebase', headSha: 'head-1' }, new AbortController().signal), undefined)
  assert.deepEqual(calls.at(-1)?.slice(2), ['branch', 'rebase', '-R', 'team/app', '--branch', 'feature', '--base-branch', 'main', '--yes'])
  assert.equal((await updateBranch(cli, ref, { method: 'rebase', headSha: 'old' }, new AbortController().signal))?.code, 'stale')
  assert.equal(calls.filter(args => args.includes('--yes')).length, 1)
  assert.equal((await updateBranch(cli, ref, { method: 'merge', headSha: 'head-1' }, new AbortController().signal))?.code, 'failed')
})

test('auto-merge only issues a disabling update; enabling is refused without a mutation', async () => {
  const { cli, calls } = fixture()
  assert.equal(await setAutoMerge(cli, ref, { enabled: false }, new AbortController().signal), undefined)
  const update = calls.find(args => args.includes('batch-update-merge-requests'))!
  assert.deepEqual(JSON.parse(update.at(-1)!), [{ RepoId: 'repo-1', Id: 'mr-42', AutoMerge: false }])
  const before = calls.length
  assert.equal((await setAutoMerge(cli, ref, { enabled: true, method: 'squash', headSha: 'head-1' }, new AbortController().signal))?.code, 'failed')
  assert.equal(calls.length, before + 1)
  assert.equal(calls.at(-1)?.[2], 'get')
})

test('multi-commit versions use SourceRef without allowing a rebase onto an unknown source repository', async () => {
  const { cli, calls } = fixture({ SourceBranchName: null, SourceRepoId: null }, { SourceRef: 'refs/merge-requests/66/166/18' })
  assert.equal(await setAutoMerge(cli, ref, { enabled: false }, new AbortController().signal), undefined)
  const result = await updateBranch(cli, ref, { method: 'rebase', headSha: 'head-1' }, new AbortController().signal)
  assert.equal(result?.code, 'failed')
  assert.equal(calls.some(args => args.includes('rebase')), false)
})
