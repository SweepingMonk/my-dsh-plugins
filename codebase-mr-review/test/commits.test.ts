import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareCommits, readCommits } from '../src/commits.ts'
import type { Bytedcli, CliResult } from '../src/bytedcli.ts'
import type { ChangeRequestRef } from '@deepseek-ai/dsh-experimental-forge/types'

const ref: ChangeRequestRef = {
  repository: { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' }, number: 42,
}
const BASE = '1111111111111111111111111111111111111111'
const HEAD = '2222222222222222222222222222222222222222'

function ok<T>(value: unknown): CliResult<T> { return { ok: true, value: value as T } }

function fixture(total: number, options: { unknownCount?: boolean; movedHead?: boolean } = {}) {
  const calls: string[][] = []
  const commit = (position: number) => ({
    Id: position === 0 ? HEAD : `commit-${String(total - 1 - position).padStart(4, '0')}`,
    Title: `commit ${position}`, Parents: position === 0 ? [] : [`commit-${position - 1}`],
    Author: { Name: 'alice', Email: 'alice@example.test', Date: '2026-12-01T00:00:00Z' },
  })
  const cli: Bytedcli = {
    json: async <T>(args: readonly string[], _signal: AbortSignal): Promise<CliResult<T>> => {
      calls.push([...args])
      if (args[2] === 'list') {
        const page = Number(args[args.indexOf('--page') + 1])
        const size = Number(args[args.indexOf('--page-size') + 1])
        const known = options.unknownCount !== true
        if (known && (page - 1) * size >= total) return ok({ page_number: page, page_size: size, commits: [] })
        const entries = known
          ? Array.from({ length: Math.min(size, total - (page - 1) * size) }, (_, index) => commit((page - 1) * size + index))
          : page <= 2 ? Array.from({ length: size }, (_, index) => commit((page - 1) * size + index)) : []
        if (page === 1 && entries.length > 0) assert.equal(entries[0]?.Id, HEAD)
        return ok({ page_number: page, page_size: size, commits: entries, revision: `${BASE}..${HEAD}` })
      }
      if (args[0] === 'codebase' && args[1] === 'mr' && args[2] === 'get') {
        return ok({ merge_request: { TargetRepoId: 'repo-1', CommitsCount: options.unknownCount === true ? undefined : total,
          Versions: [{ Number: 1, SourceCommitId: options.movedHead === true ? 'moved' : HEAD, BaseCommitId: BASE }] },
        version: { Number: 1, SourceCommitId: options.movedHead === true ? 'moved' : HEAD, BaseCommitId: BASE } })
      }
      throw new Error(`unexpected json command: ${args.join(' ')}`)
    },
    raw: async () => { throw new Error('unexpected raw command') },
  }
  return { cli, calls }
}

test('commits returns the oldest limit even beyond ten pages', async () => {
  const { cli, calls } = fixture(1005)
  const result = await readCommits(cli, ref, { headSha: HEAD, baseSha: BASE, repositoryId: 'repo-1', expectedCommits: 1005 }, new AbortController().signal)
  if ('code' in result) assert.fail(result.message)
  assert.equal(result.commits.length, 250)
  assert.equal(result.commits[0]?.sha, 'commit-0000')
  assert.equal(result.commits.at(-1)?.sha, 'commit-0249')
  assert.equal(result.truncated, true)
  assert.equal(calls.filter(args => args[0] === 'codebase' && args[1] === 'commit').length, 11)
  assert.equal(calls.at(-1)?.[2], 'get')
})

test('commits reads to a short page when the host gives no count', async () => {
  const { cli } = fixture(200, { unknownCount: true })
  const result = await readCommits(cli, ref, { headSha: HEAD, baseSha: BASE, repositoryId: 'repo-1' }, new AbortController().signal, 150)
  if ('code' in result) assert.fail(result.message)
  assert.equal(result.commits[0]?.sha, 'commit-0000')
  assert.equal(result.commits.at(-1)?.sha, 'commit-0149')
  assert.equal(result.truncated, true)
})

test('commits refuses a changed version after reading pages', async () => {
  const { cli } = fixture(1, { movedHead: true })
  const result = await readCommits(cli, ref, { headSha: HEAD, baseSha: BASE, repositoryId: 'repo-1', expectedCommits: 1 }, new AbortController().signal)
  assert.equal('code' in result && result.code, 'stale')
})

test('compare reads real patches between the exact two commits', async () => {
  let raw: readonly string[] = []
  const cli: Bytedcli = {
    json: async () => { throw new Error('unused json') },
    raw: async (args, _signal) => {
      raw = args
      return ok({ Result: { Files: [{ Path: 'a.ts', FromPath: 'a.ts', ToPath: 'a.ts', FromCommit: BASE, ToCommit: HEAD,
        ChangeType: 'modified', RawPatch: '@@ -1 +1 @@\n-old\n+new' }] } })
    },
  }
  const result = await compareCommits(cli, 'repo-1', BASE, HEAD, new AbortController().signal)
  assert.equal(typeof result, 'string')
  assert.match(String(result), /-old\n\+new/)
  assert.ok(raw.includes('IsStraight=true') && raw.includes('Context=3'))
  assert.ok(raw.includes(`FromCommit=${BASE}`) && raw.includes(`ToCommit=${HEAD}`))
})

test('compare rejects missing patches and permits an actually empty file list', async () => {
  const responses: unknown[] = [
    { Result: { Files: [{ Path: 'a', FromCommit: BASE, ToCommit: HEAD, RawPatch: null }] } },
    { Result: { Files: [] } },
  ]
  const cli: Bytedcli = {
    json: async () => { throw new Error('unused json') },
    raw: async () => ok(responses.shift()),
  }
  const missing = await compareCommits(cli, 'repo-1', BASE, HEAD, new AbortController().signal)
  assert.equal(typeof missing !== 'string' && missing.code, 'unavailable')
  assert.equal(await compareCommits(cli, 'repo-1', BASE, HEAD, new AbortController().signal), '')
})
