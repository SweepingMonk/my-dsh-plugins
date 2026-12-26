import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestReviews, reviewerCandidates, setAutoMerge, updateBranch } from '../src/overview.ts'
import type { Bytedcli, CliResult } from '../src/bytedcli.ts'
import type { ChangeRequestRef } from '@deepseek-ai/dsh-experimental-forge/types'

const ref: ChangeRequestRef = {
  repository: { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' }, number: 42,
}
function ok<T>(value: unknown): CliResult<T> { return { ok: true, value: value as T } }

function fixture(overrides: Record<string, unknown> = {}) {
  const calls: string[][] = []
  const cli: Bytedcli = {
    json: async <T>(args: readonly string[], _signal: AbortSignal): Promise<CliResult<T>> => {
      calls.push([...args])
      if (args[2] === 'get' && args[1] === 'mr') return ok({ merge_request: {
        Id: 'mr-42', TargetRepoId: 'repo-1', SourceRepoId: 'repo-1', SourceBranchName: 'feature', TargetBranchName: 'main',
        Status: 'open', CreatedBy: { Username: 'alice' }, CurrentUser: { CanUpdate: true },
        AutoMerge: true, ...overrides,
      }, version: { SourceCommitId: 'head-1', BaseCommitId: 'base-1' } })
      if (args.includes('suggest')) return ok({ suggested_reviewers: [{ username: 'bob' }, { username: 'alice' }] })
      if (args[1] === 'user' && args[2] === 'get') return ok({ User: { Username: 'bob', AvatarURL: null, DisplayName: { Content: 'Bob' } } })
      return ok({ success: true })
    },
    raw: async () => { throw new Error('unused raw command') },
  }
  return { cli, calls }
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
  const { cli } = fixture()
  const candidates = await reviewerCandidates(cli, ref, 'bob', new AbortController().signal)
  assert.ok(Array.isArray(candidates))
  assert.deepEqual(candidates, [{ login: 'bob', name: 'Bob', avatarUrl: null, suggested: true }])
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
