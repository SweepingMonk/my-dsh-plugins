import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBytedcli, type Bytedcli, type CliResult, type CommandOutcome, type CommandRunner } from '../src/bytedcli.ts'
import { createCodebaseProvider } from '../src/provider.ts'
import type { ForgeReviewWrite } from '@deepseek-ai/dsh-experimental-forge/types'

const URL = 'https://code.byted.org/team/app/merge_requests/42'

function success(data: unknown): CommandOutcome {
  return { exitCode: 0, stdout: JSON.stringify({ status: 'success', data }), stderr: '' }
}

function failure(message = 'boom', code = 'Boom'): CommandOutcome {
  return { exitCode: 1, stdout: JSON.stringify({ status: 'error', data: null, error: { code, message } }), stderr: '' }
}

function rawOk<T>(value: T): CliResult<T> { return { ok: true, value } }

function rawField(args: readonly string[], name: string): string {
  const value = args.find(arg => arg.startsWith(`${name}=`))
  assert.ok(value !== undefined, `missing raw field ${name}`)
  return value.slice(name.length + 1)
}

function comparison(head = 'head-1', base = 'base-1', number = 1) {
  return {
    version: { Number: number, SourceCommitId: head, BaseCommitId: base },
    range: { from: base, to: head },
  }
}

function stats(additions: number, deletions: number) {
  const files = additions === 0 && deletions === 0 ? [] : [{ Path: 'a.ts', LinesInserted: additions, LinesDeleted: deletions }]
  return { files, summary: { files: files.length, insertions: additions, deletions } }
}

function detail(head = 'head-1', base = 'base-1', number = 1) {
  const { version } = comparison(head, base, number)
  return {
    merge_request: {
      Id: '423001', TargetRepoId: '965346', SourceRepoId: '965346',
      Number: 42, Title: 'fix: retry', Description: 'body', Status: 'open', Draft: false,
      CreatedBy: { Username: 'alice', AvatarURL: null, Type: 'personal' },
      CurrentUser: { CanUpdate: true, CanApprove: true, CanDisapprove: true },
      CreatedAt: '2026-12-01T00:00:00Z', UpdatedAt: '2026-12-02T00:00:00Z',
      SourceBranchName: 'fix-retry', TargetBranchName: 'main', URL,
      MergeMethod: 'rebase_merge', SquashCommits: true,
      Versions: [version],
    },
    version,
  }
}

function status(head = 'head-1') {
  return {
    merge_request: { source_commit_id: head },
    mergeability: { mergeable: true },
    review: { status: 'pending', approved_by: [], disapproved_by: [] },
    check_runs: { summary: 'all_passed', truncated: false, items: [{ name: 'unit', status: 'completed', conclusion: 'succeeded' }] },
    threads: { unresolved_count: 2 },
  }
}

interface Harness {
  readonly provider: ReturnType<typeof createCodebaseProvider>
  readonly calls: string[][]
  readonly run: CommandRunner
}

function harness(
  handle: (args: readonly string[], argv: readonly string[]) => CommandOutcome | undefined,
  rawHandle?: (args: readonly string[]) => CliResult<unknown> | undefined,
): Harness {
  const calls: string[][] = []
  const run: CommandRunner = async (argv) => {
    calls.push([...argv])
    const args = argv.slice(2)
    if (args[0] === 'codebase' && args[1] === 'user' && args[2] === 'get') return success({ User: { Username: 'viewer' } })
    const result = handle(args, argv)
    if (result === undefined) throw new Error(`unexpected bytedcli command: ${args.join(' ')}`)
    return result
  }
  const base = createBytedcli({ command: 'bytedcli', timeoutMs: 5000, maxOutputBytes: 1_000_000, run })
  const cli: Bytedcli = {
    json: base.json,
    raw: async <T>(args: readonly string[], signal: AbortSignal): Promise<CliResult<T>> => {
      const result = rawHandle?.(args)
      return result !== undefined ? result as CliResult<T> : await base.raw<T>(args, signal)
    },
  }
  const provider = createCodebaseProvider({ cli, maxViewerItems: 100, now: () => 1_000, viewerCacheMs: 300_000 })
  return { provider, calls, run }
}

function searchItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    Number: 42, URL, Title: 'fix: retry', Status: 'open', Draft: false,
    CreatedBy: { Username: 'alice' }, CreatedAt: '2026-12-01T00:00:00Z', UpdatedAt: '2026-12-02T00:00:00Z',
    CheckRunSummaryStatus: 'pending', ReviewStatus: { Status: 'pending' },
    Versions: [{ Number: 1, SourceCommitId: 'head-1' }],
    ...overrides,
  }
}

function reviewThreads(head = 'head-1') {
  return {
    merge_request: detail(head).merge_request,
    threads: [{ Id: 't1', Comments: [{ Id: 'c1', Content: 'existing' }], DraftComments: [] }],
  }
}

const QUERY = {
  host: 'code.byted.org', filter: 'review-requested' as const, repository: null, limit: 50,
  state: 'open' as const, order: 'updated' as const, author: null,
}

async function fetchOne(provider: Harness['provider'], signal = new AbortController().signal) {
  const ref = provider.changeRequestFromUrl(URL)!
  const [result] = (await provider.status.fetch([ref], signal)).values()
  assert.ok(result !== undefined)
  return result
}

test('listForViewer maps reviewer assignments and sends the selected order limit and state', async () => {
  let searchArgs: readonly string[] = []
  const { provider, calls } = harness(args => {
    return args.includes('never') ? success({}) : undefined
  }, args => {
    if (args[0] !== 'SearchMergeRequests') return undefined
    searchArgs = args
    return rawOk({ Result: { MergeRequests: [
      searchItem({ Number: 41, URL: 'https://code.byted.org/team/app/merge_requests/41', UpdatedAt: '2026-12-01T00:00:00Z' }),
      searchItem(),
      searchItem({ Number: 40, URL: 'https://code.byted.org/team/app/merge_requests/40', Draft: true }),
    ], NextPageToken: '' } })
  })
  const result = await provider.viewer!.list(QUERY, new AbortController().signal)
  assert.ok(!('code' in result))
  if ('code' in result) return
  const list = result
  assert.equal(list.viewer, 'viewer')
  assert.deepEqual(list.items.map(item => item.ref.number), [42, 41])
  assert.equal(list.total, 2)
  assert.deepEqual(JSON.parse(rawField(searchArgs, 'Filter')), { And: [{ ReviewerUsername: 'viewer' }, { Status: 'open' }] })
  assert.equal(rawField(searchArgs, 'PageSize'), '100')
  assert.equal(rawField(searchArgs, 'SortBy'), 'UpdatedAt')
  assert.equal(rawField(searchArgs, 'SortOrder'), 'Desc')
  const selector = JSON.parse(rawField(searchArgs, 'Selector'))
  assert.equal(selector.Branch, true)
  assert.equal(selector.Version, undefined)
  assert.equal(calls.some(args => args.includes('search')), false)
})

test('countForViewer pages through open reviewer assignments', async () => {
  let page = 0
  const { provider } = harness(() => undefined, args => {
    if (args[0] !== 'SearchMergeRequests') return undefined
    const filter = JSON.parse(rawField(args, 'Filter'))
    if (filter.And.some((item: Record<string, unknown>) => item.AuthorUsername !== undefined)) {
      return rawOk({ Result: { MergeRequests: [], NextPageToken: '' } })
    }
    page += 1
    if (args.includes('PageToken=token')) return rawOk({ Result: {
      MergeRequests: [searchItem({ Number: 43, URL: 'https://code.byted.org/team/app/merge_requests/43' })], NextPageToken: '',
    } })
    return rawOk({ Result: {
      MergeRequests: [searchItem(), searchItem({ Number: 40, URL: 'https://code.byted.org/team/app/merge_requests/40', Draft: true })], NextPageToken: 'token',
    } })
  })
  const count = await provider.viewer!.count('code.byted.org', new AbortController().signal)
  assert.ok(count instanceof Map)
  assert.equal((count as Map<string, number>).get('review-requested'), 2)
    assert.equal(page, 2)
    assert.equal((count as Map<string, number>).get('authored'), 0)
})

test('open excludes draft change requests and keeps paging past them to fill the page', async () => {
  let page = 0
  const { provider } = harness(() => undefined, args => {
    if (args[0] !== 'SearchMergeRequests') return undefined
    page += 1
    if (args.includes('PageToken=more')) return rawOk({ Result: { MergeRequests: [searchItem({ Number: 42 })], NextPageToken: '' } })
    return rawOk({ Result: {
      MergeRequests: [
        searchItem({ Number: 41, URL: 'https://code.byted.org/team/app/merge_requests/41', Draft: true }),
        searchItem({ Number: 40, URL: 'https://code.byted.org/team/app/merge_requests/40', Draft: true }),
      ],
      NextPageToken: 'more',
    } })
  })
  const list = await provider.viewer!.list({ ...QUERY, limit: 1 }, new AbortController().signal)
  assert.ok(!('code' in list))
  if ('code' in list) return
  assert.deepEqual(list.items.map(item => [item.ref.number, item.draft]), [[42, false]])
  assert.equal(list.total, 1)
  assert.equal(page, 2)
})

test('fetch reads versioned statistics without a patch and caches them by both commits', async () => {
  let base = 'base-1'
  let number = 1
  const { provider, calls } = harness(args => {
    if (args[0] === 'codebase' && args[1] === 'repo' && args[2] === 'get') {
      return success({ Repository: { Id: '965346', AllowedMergeMethods: ['rebase_merge'], SquashCommitsBeforeMergeLevel: 'required' } })
    }
    if (args[2] === 'get') return success(detail('head-1', base, number))
    if (args.includes('status')) return success(status())
    if (args.includes('reviewer')) return success({ reviewers: [{ Username: 'bob', AvatarURL: null, RequiredApprover: true }] })
    if (args[2] === 'files') {
      return success({
        ...comparison('head-1', base, number),
        ...stats(number * 2, 1),
      })
    }
    return undefined
  })
  const snapshot = await fetchOne(provider)
  assert.ok(!('code' in snapshot))
  assert.equal(snapshot.headSha, 'head-1')
  assert.equal(snapshot.reviewers[0]?.login, 'bob')
  assert.equal(snapshot.checks[0]?.state, 'success')
  assert.equal(snapshot.unresolvedThreads, 2)
  assert.equal(snapshot.additions, 2)
  assert.equal(snapshot.deletions, 1)
  assert.equal(snapshot.mergeReady, true)
  assert.deepEqual(snapshot.mergeMethods, ['squash'])
  assert.deepEqual(calls.map(args => args[4]), ['get', 'get', 'status', 'reviewer', 'files'])
  assert.deepEqual(calls[4]?.slice(4), ['files', '42', '-R', 'team/app', '--version', '1'])
  assert.ok(calls.find(args => args.includes('status'))!.includes('--compact'))

  calls.length = 0
  assert.deepEqual(await fetchOne(provider), snapshot)
  assert.deepEqual(calls.map(args => args[4]), ['get', 'get', 'status', 'reviewer'])

  base = 'base-2'
  number = 2
  calls.length = 0
  const changedBase = await fetchOne(provider)
  assert.ok(!('code' in changedBase))
  assert.equal(changedBase.headSha, 'head-1')
  assert.equal(changedBase.baseSha, 'base-2')
  assert.equal(changedBase.additions, 4)
  assert.deepEqual(calls[4]?.slice(4), ['files', '42', '-R', 'team/app', '--version', '2'])
})

test('fetchChecks reuses the in-flight repository and MR identity', async () => {
  const rawActions: string[] = []
  const { provider } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    if (args[2] === 'get') return success(detail())
    if (args.includes('status')) return success(status())
    if (args.includes('reviewer')) return success({ reviewers: [] })
    if (args[2] === 'files') return success({ ...comparison(), ...stats(0, 0) })
    return undefined
  }, args => {
    if (args[0] !== 'GetMergeRequest' && args[0] !== 'ListCheckRuns') return undefined
    rawActions.push(args[0])
    if (args[0] === 'ListCheckRuns') {
      return rawOk({ Result: {
        CheckRuns: [{ Id: 'check-1', Name: 'unit', Status: 'completed', Conclusion: 'succeeded', CommitId: 'head-1' }],
        TotalCount: 1, PageNumber: 1, PageSize: 100,
      } })
    }
    return rawOk({ Result: { MergeRequest: { Id: '423001', Versions: [comparison().version] } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const result = await provider.status.fetchChecks!(ref, new AbortController().signal)
  assert.ok(!('code' in result), 'code' in result ? result.message : undefined)
  assert.deepEqual(rawActions, ['ListCheckRuns', 'GetMergeRequest'])
})

test('fetch rejects missing or incompatible status data before loading line statistics', async () => {
  for (const [response, code] of [
    [success(status('head-2')), 'stale'],
    [success({ ...status(), merge_request: {} }), 'unavailable'],
    [success({ ...status(), check_runs: undefined }), 'unavailable'],
    [failure('Too Many Requests', '429'), 'rate-limited'],
  ] as const) {
    const { provider, calls } = harness(args => {
      if (args[2] === 'get') return success(detail())
      if (args[0] === 'codebase' && args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
      if (args[2] === 'status') return response
      if (args[2] === 'reviewer') return success({ reviewers: [] })
      return undefined
    })
    const snapshot = await fetchOne(provider)
    assert.equal('code' in snapshot && snapshot.code, code)
    assert.deepEqual(calls.map(args => args[4]), ['get', 'get', 'status', 'reviewer'])
  }
})

test('fetch does not hand the review UI an apparently green list with unknown conclusions', async () => {
  const passed = status().check_runs.items[0]!
  const unknown = { name: 'other', status: 'completed', conclusion: null }
  const failed = { name: 'lint', status: 'completed', conclusion: 'failed' }
  let checkRuns: unknown
  const { provider } = harness(args => {
    if (args[2] === 'get') return success(detail())
    if (args[2] === 'status') return success({ ...status(), check_runs: checkRuns })
    if (args[2] === 'reviewer') return success({ reviewers: [] })
    if (args[2] === 'files') return success({ ...comparison(), ...stats(3, 1) })
    return undefined
  })
  checkRuns = { summary: 'unknown', truncated: false, items: [passed, unknown] }
  const unconfirmed = await fetchOne(provider)
  assert.equal('code' in unconfirmed && unconfirmed.code, 'unavailable')

  checkRuns = { summary: 'partial', truncated: true, items: [passed] }
  const partial = await fetchOne(provider)
  assert.ok(!('code' in partial))
  assert.equal(partial.checksRollup, 'none')
  assert.equal(partial.checksTruncated, true)

  checkRuns = { summary: 'unknown', truncated: false, items: [unknown, failed] }
  const withFailure = await fetchOne(provider)
  assert.ok(!('code' in withFailure))
  assert.equal(withFailure.checksRollup, 'failure')
  assert.equal(withFailure.checksTruncated, false)

  checkRuns = { summary: 'no_checks', truncated: false, items: [] }
  const noChecks = await fetchOne(provider)
  assert.ok(!('code' in noChecks))
  assert.equal(noChecks.checksRollup, 'none')
})

test('fetch refuses fallback or unverifiable statistics and can recover without downloading a patch', async () => {
  const valid = { ...comparison(), ...stats(0, 0) }
  let response: unknown
  const { provider, calls } = harness(args => {
    if (args[2] === 'get') return success(detail())
    if (args[2] === 'status') return success(status())
    if (args[2] === 'reviewer') return success({ reviewers: [] })
    if (args[2] === 'files') return success(response)
    return undefined
  })
  const rejected = [
    [{ ...valid, ...comparison('head-1', 'base-1', 2) }, 'stale'],
    [{ ...valid, ...comparison('head-1', 'base-2', 1) }, 'stale'],
    [{ ...valid, merge_request: detail('head-2', 'base-1', 2).merge_request }, 'stale'],
    [{ ...valid, range: { from: 'base-1', to: 'head-2' } }, 'unavailable'],
    [{ ...valid, range: { from: 'base-1' } }, 'unavailable'],
    [{ ...valid, summary: { files: 0, insertions: 0, deletions: -1 } }, 'unavailable'],
    [{ ...valid, files: [{ Path: 'a.ts', LinesInserted: null, LinesDeleted: 0 }], summary: { ...valid.summary, files: 1 } }, 'unavailable'],
  ] as const
  for (const [value, code] of rejected) {
    response = value
    const snapshot = await fetchOne(provider)
    assert.equal('code' in snapshot && snapshot.code, code)
  }
  response = valid
  const snapshot = await fetchOne(provider)
  assert.ok(!('code' in snapshot))
  assert.deepEqual([snapshot.additions, snapshot.deletions], [0, 0])
  assert.equal(calls.filter(args => args[4] === 'files').length, rejected.length + 1)
  assert.ok(calls.every(args => args[4] !== 'diff'))
})

test('warning checks remain a failure instead of blocking the whole snapshot', async () => {
  const warningStatus = {
    ...status(),
    check_runs: {
      ...status().check_runs,
      summary: 'some_failed',
      items: [{ name: '[Bits Analysis] Merge Check', status: 'completed', conclusion: 'warning' }, ...status().check_runs.items],
    },
  }
  const { provider } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    if (args[2] === 'get') return success(detail())
    if (args.includes('status')) return success(warningStatus)
    if (args.includes('reviewer')) return success({ reviewers: [] })
    if (args[2] === 'files') return success({ ...comparison(), ...stats(0, 0) })
    return undefined
  })
  const snapshot = await fetchOne(provider)
  assert.ok(!('code' in snapshot))
  assert.equal(snapshot.checks[0]?.state, 'failure')
  assert.equal(snapshot.checksRollup, 'failure')
})

test('diff returns only verified patches and refuses changed or unproven comparisons', async () => {
  const verified = {
    ...comparison(),
    files: [{ Path: 'a.ts', FromPath: 'a.ts', ToPath: 'a.ts', ChangeType: 'modified', RawPatch: '@@ -1 +1 @@\n-a\n+b' }],
  }
  let response: unknown = verified
  const { provider } = harness(args => args[2] === 'diff' ? success(response) : undefined)
  const ref = provider.changeRequestFromUrl(URL)!
  const signal = new AbortController().signal
  const patch = await provider.code.diff(ref, 'head-1', signal, 'base-1')
  assert.equal(typeof patch, 'string')
  assert.match(String(patch), /diff --git a\/a\.ts b\/a\.ts/)
  for (const [value, expected] of [
    [{ ...verified, ...comparison('head-2', 'base-1', 2) }, 'stale'],
    [{ ...verified, ...comparison('head-1', 'base-2', 2) }, 'stale'],
    [{ ...verified, version: undefined }, 'unavailable'],
    [{ ...verified, range: { from: 'base-2', to: 'head-1' } }, 'unavailable'],
    [{ ...verified, files: [{ Path: 'x', TooLarge: true }] }, 'too-large'],
  ] as const) {
    response = value
    const result = await provider.code.diff(ref, 'head-1', signal, 'base-1')
    assert.equal(typeof result !== 'string' && result.code, expected)
  }
})

test('readReview refuses a moved head and maps comment threads otherwise', async () => {
  const comments = (head: string) => ({
    merge_request: { Versions: [{ Number: 1, SourceCommitId: head }] },
    total_thread_count: 1,
    threads: [{
      Id: 't1', Status: 'open', Outdated: false,
      Positions: [{ Side: 'new', NewCommitId: head, Path: 'a.ts', StartLine: 3, EndLine: 3 }],
      Comments: [{ Id: 'c1', Content: 'hello', CreatedAt: '2026-12-01T00:00:00Z', CreatedBy: { Username: 'bob' } }],
      CurrentUser: { CanUpdate: true },
    }],
  })
  let currentHead = 'head-1'
  const { provider } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    return undefined
  }, args => {
    if (args[0] === 'ListThreads') return rawOk({ Result: { Threads: comments(currentHead).threads } })
    if (args[0] !== 'GetMergeRequest') return undefined
    const current = detail(currentHead)
    return rawOk({ Result: { MergeRequest: { ...current.merge_request, Versions: [current.version] } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const good = await provider.review!.read!(ref, 'head-1', new AbortController().signal)
  assert.ok(!('code' in good), 'code' in good ? good.message : undefined)
  if ('code' in good) return
  assert.equal(good.threads.length, 1)
  assert.equal(good.threads[0]?.current?.startLine, 3)
  currentHead = 'head-2'
  const stale = await provider.review!.read!(ref, 'head-1', new AbortController().signal)
  assert.equal('threads' in stale ? '' : stale.code, 'stale')
})

test('writeReview checks the head before any write and sends the matching command', async () => {
  const { provider, calls } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    if (args[0] === 'codebase' && args[1] === 'mr' && args[2] === 'get') return success(detail())
    if (args.includes('comment') && args.includes('reply')) return success({})
    if (args.includes('comment') && args.includes('draft')) return success({ DraftComment: { Id: 'd1' } })
    return undefined
  }, args => {
    if (args[0] !== 'GetThread') return undefined
    return rawOk({ Result: { Thread: { Id: 't1', CommentableType: 'merge_request', CommentableId: '423001' } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!

  const reply: ForgeReviewWrite = { kind: 'reply', headSha: 'head-1', thread: 't1' as never, body: 'done', pending: false }
  const replied = await provider.review!.write!(ref, reply, new AbortController().signal)
  assert.deepEqual(replied, { ok: true })
  assert.ok(calls.some(args => args.includes('reply') && args.includes('--thread-id') && args.includes('t1')))

  calls.length = 0
  const pending = await provider.review!.write!(ref, {
    kind: 'add-pending', headSha: 'head-1', comment: { path: 'a.ts', side: 'R', startLine: 4, endLine: 5, body: 'please fix' },
  }, new AbortController().signal)
  assert.deepEqual(pending, { ok: true })
  const draft = calls.find(args => args.includes('draft'))!
  const position = JSON.parse(draft[draft.indexOf('--position-json') + 1]!)
  assert.equal(position.OldCommitId, 'base-1')
  assert.equal(position.NewCommitId, 'head-1')
  assert.equal(position.Side, 'new')
  assert.equal(position.Path, 'a.ts')
  assert.equal(position.StartLine, 4)
  assert.ok(draft.includes('--commit-id') && draft.includes('head-1'))

  calls.length = 0
  const stale = await provider.review!.write!(ref, {
    kind: 'reply', headSha: 'old-head', thread: 't1' as never, body: 'no', pending: false,
  }, new AbortController().signal)
  assert.equal(stale.ok, false)
  assert.equal(!stale.ok && stale.code, 'stale')
  assert.equal(calls.filter(args => args.includes('reply')).length, 0)
  assert.equal(calls.length, 1)
})

test('merging is refused without starting any CLI command', async () => {
  const { provider, calls } = harness(() => success({}))
  const ref = provider.changeRequestFromUrl(URL)!
  const signal = new AbortController().signal
  const merge = await provider.actions.merge(ref, { method: 'squash', headSha: 'head-1' }, signal)
  assert.equal(merge?.code, 'failed')
  assert.match(merge?.message ?? '', /Merge in Codebase/)
  assert.deepEqual(calls, [])
})

test('writeReview reports an unknown outcome without retrying', async () => {
  const { provider, calls } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    if (args[0] === 'codebase' && args[1] === 'mr' && args[2] === 'get') return success(detail())
    if (args.includes('reply')) return { exitCode: null, stdout: '', stderr: '', timedOut: true }
    return undefined
  }, args => {
    if (args[0] !== 'GetThread') return undefined
    return rawOk({ Result: { Thread: { Id: 't1', CommentableType: 'merge_request', CommentableId: '423001' } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const result = await provider.review!.write!(ref, {
    kind: 'reply', headSha: 'head-1', thread: 't1' as never, body: 'hi', pending: false,
  }, new AbortController().signal)
  assert.equal(result.ok, false)
  assert.equal(!result.ok && result.code, 'unknown')
  assert.deepEqual(calls.map(args => args[4]), ['get', 'get', 'get', 'comment'])
})

test('submitReview pins single comments and standalone reviews to the reviewed commits', async () => {
  const { provider, calls } = harness(args => {
    if (args[0] === 'codebase' && args[1] === 'mr' && args[2] === 'get') return success(detail())
    if (args.includes('create')) return success({})
    if (args.includes('review')) return success({})
    return undefined
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const comment = await provider.review!.submit!(ref, {
    kind: 'comment', headSha: 'head-1', comment: { path: 'a.ts', side: 'L', startLine: 2, endLine: 2, body: 'typo' },
  }, new AbortController().signal)
  assert.equal(comment.ok, true)
  const create = calls.find(args => args.includes('create'))!
  assert.ok(create.includes('--old-commit-id') && create.includes('base-1'))
  assert.ok(create.includes('--new-commit-id') && create.includes('head-1'))
  assert.ok(create.includes('--side') && create.includes('old'))

  calls.length = 0
  const review = await provider.review!.submit!(ref, {
    kind: 'review', headSha: 'head-1', event: 'request-changes', body: 'please fix',
    comments: [],
  }, new AbortController().signal)
  assert.equal(review.ok, true)
  assert.deepEqual(calls.map(args => args[4]), ['get', 'review'])
  assert.deepEqual(calls[1]?.slice(4), [
    'review', '-R', 'team/app', '--mr-id', '423001', '--commit-id', 'head-1',
    '--request-changes', '--publish-draft-comments', 'false', '--body', 'please fix',
  ])

  calls.length = 0
  const stale = await provider.review!.submit!(ref, { kind: 'review', headSha: 'old-head', event: 'approve', body: '', comments: [] }, new AbortController().signal)
  assert.equal(!stale.ok && stale.code, 'stale')
  assert.deepEqual(calls.map(args => args[4]), ['get'])
})

test('viewed marks still check the head; ordinary comments and state changes remain available', async () => {
  const { provider, calls } = harness(args => {
    if (args[0] === 'codebase' && args[1] === 'mr' && args[2] === 'get') return success(detail())
    if (args.includes('file-review') && args.includes('list')) return success({ files: [{ path: 'a.ts', viewed: true }] })
    if (args.includes('file-review') && args.includes('update')) return success({})
    if (args.includes('update') || args.includes('close') || args.includes('reopen')) return success({})
    if (args[2] === 'comment' && args[3] === 'create') return success({})
    return undefined
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const viewed = await provider.review!.viewed!.viewedFiles(ref, 'head-1', new AbortController().signal)
  assert.deepEqual(viewed, { headSha: 'head-1', files: { 'a.ts': 'viewed' }, truncated: false })
  const set = await provider.review!.viewed!.setViewed(ref, { path: 'a.ts', viewed: false, headSha: 'head-1' }, new AbortController().signal)
  assert.equal(set, undefined)
  const update = calls.find(args => args.includes('file-review') && args.includes('update'))!
  assert.ok(update.includes('--state') && update.includes('unviewed') && update.includes('--yes'))

  const stale = await provider.review!.viewed!.setViewed(ref, { path: 'a.ts', viewed: true, headSha: 'old' }, new AbortController().signal)
  assert.equal(stale?.code, 'stale')

  calls.length = 0
  assert.equal(await provider.discussion!.addComment!(ref, 'general comment', new AbortController().signal), undefined)
  assert.equal(await provider.actions.markReady(ref, new AbortController().signal), undefined)
  assert.equal(await provider.actions.changeState!(ref, 'draft', new AbortController().signal), undefined)
  assert.equal(await provider.actions.changeState!(ref, 'close', new AbortController().signal), undefined)
  assert.equal(await provider.actions.changeState!(ref, 'reopen', new AbortController().signal), undefined)
  assert.ok(calls.some(args => args.includes('update') && args.includes('--draft')))
  assert.ok(calls.some(args => args.includes('update') && args.includes('--ready')))
  assert.deepEqual(calls.map(args => args[4]), ['comment', 'update', 'update', 'close', 'reopen'])
})

test('diff aborts with the caller signal instead of returning a failure', async () => {
  const controller = new AbortController()
  const { provider } = harness(() => {
    controller.abort(new Error('cancelled'))
    return undefined
  })
  const ref = provider.changeRequestFromUrl(URL)!
  await assert.rejects(provider.code.diff(ref, 'head-1', controller.signal), /cancelled/)
})

test('an aborted statistics read does not populate the cache for the next snapshot', async () => {
  const controller = new AbortController()
  let filesCalls = 0
  const { provider } = harness(args => {
    if (args[2] === 'get') return success(detail())
    if (args[2] === 'status') return success(status())
    if (args[2] === 'reviewer') return success({ reviewers: [] })
    if (args[2] !== 'files') return undefined
    filesCalls += 1
    if (filesCalls === 1) controller.abort(new Error('cancelled while reading statistics'))
    return success({ ...comparison(), ...stats(filesCalls, 1) })
  })
  await assert.rejects(fetchOne(provider, controller.signal), /cancelled while reading statistics/)
  const snapshot = await fetchOne(provider)
  assert.ok(!('code' in snapshot))
  assert.equal(snapshot.additions, 2)
  assert.equal(filesCalls, 2)
})

test('readiness reports missing and unauthenticated states from the CLI', async () => {
  const missing = createCodebaseProvider({
    cli: createBytedcli({
      command: 'bytedcli', timeoutMs: 1000, maxOutputBytes: 1000,
      run: async () => ({ exitCode: null, stdout: '', stderr: '', spawnError: Object.assign(new Error('no'), { code: 'ENOENT' }) }),
    }),
    maxViewerItems: 100,
  })
  assert.equal((await missing.readiness('code.byted.org', new AbortController().signal)).state, 'tool-missing')

  const unauth = createCodebaseProvider({
    cli: createBytedcli({
      command: 'bytedcli', timeoutMs: 1000, maxOutputBytes: 1000,
      run: async () => failure('Please log in', 'Unauthorized'),
    }),
    maxViewerItems: 100,
  })
  const readiness = await unauth.readiness('code.byted.org', new AbortController().signal)
  assert.equal(readiness.state, 'unauthenticated')
  assert.equal(readiness.signIn?.command, 'bytedcli auth login')
})

test('findByHead excludes the default branch and forks', async () => {
  const { provider, calls } = harness(() => undefined, args => {
    if (args[0] !== 'SearchMergeRequests') return undefined
    assert.equal(JSON.parse(rawField(args, 'Selector')).Repository, true)
    return rawOk({ Result: { MergeRequests: [
      searchItem({ Number: 42, SourceBranchName: 'feature', SourceRepoId: 'other', TargetRepoId: 'repo-1' }),
      searchItem({ Number: 43, URL: 'https://code.byted.org/team/app/merge_requests/43', SourceBranchName: 'feature', SourceRepoId: 'repo-1', TargetRepoId: 'repo-1' }),
    ].map(item => ({ ...item, SourceRepository: { Id: 'repo-1', DefaultBranch: 'main' }, TargetRepository: { Id: 'repo-1', DefaultBranch: 'main' } })), NextPageToken: '' } })
  })
  const repository = { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' }
  const signal = new AbortController().signal
  assert.deepEqual(await provider.findByHead(repository, 'main', signal), [])
  const found = await provider.findByHead(repository, 'feature', signal)
  if (!Array.isArray(found)) assert.fail('findByHead unexpectedly returned a failure')
  assert.deepEqual(found.map(item => item.number), [43])
  assert.equal(calls.length, 0)
})

test('findByHead returns unsupported host, CLI and unreadable response failures', async () => {
  const repository = { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' }
  const signal = new AbortController().signal
  const { provider } = harness(() => success({}))
  assert.deepEqual(await provider.findByHead({ ...repository, host: 'example.com' }, 'feature', signal), {
    code: 'unsupported', message: 'This provider does not find change requests on example.com',
  })

  const cliFailure = harness(() => undefined, args => {
    if (args[0] === 'SearchMergeRequests') return { ok: false, failure: { code: 'unavailable', message: 'Boom: denied', unknown: false } }
    return undefined
  })
  assert.deepEqual(await cliFailure.provider.findByHead(repository, 'feature', signal), {
    code: 'unavailable', message: 'Boom: denied',
  })

  const malformed = harness(() => undefined, args => {
    if (args[0] === 'SearchMergeRequests') return rawOk({ Result: { MergeRequests: null } })
    return undefined
  })
  assert.deepEqual(await malformed.provider.findByHead(repository, 'feature', signal), {
    code: 'unavailable', message: 'Codebase returned no merge request search page',
  })
})

test('description reads labels through the raw API and caches repository identity', async () => {
  const { provider, calls } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: 'repo-1' } })
    return undefined
  }, args => {
    if (args[0] !== 'GetMergeRequest') return undefined
    assert.equal(rawField(args, 'Selector'), '{"Labels":true}')
    return rawOk({ Result: { MergeRequest: { Description: 'description', CreatedAt: '2026-12-01T00:00:00Z', Labels: [] } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const signal = new AbortController().signal
  assert.deepEqual(await provider.discussion!.readDescription!(ref, signal), {
    body: 'description', labels: [], labelsTruncated: false, images: {}, imagesExpireAt: null, createdAt: '2026-12-01T00:00:00Z',
  })
  assert.ok((await provider.discussion!.readDescription!(ref, signal)) !== undefined)
  assert.equal(calls.filter(args => args[2] === 'codebase' && args[3] === 'repo' && args[4] === 'get').length, 1)
})

test('mergeBase reads the exact repository and revisions', async () => {
  const mergeBase = '1111111111111111111111111111111111111111'
  const base = '2222222222222222222222222222222222222222'
  const head = '3333333333333333333333333333333333333333'
  const { provider } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: 'repo-1' } })
    return undefined
  }, args => {
    if (args[0] !== 'GetMergeBase') return undefined
    assert.deepEqual(args, ['GetMergeBase', '-f', 'RepoId=repo-1', '-f', `Revisions[]=${base}`, '-f', `Revisions[]=${head}`])
    return rawOk({ Result: { MergeBaseCommitId: mergeBase } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  assert.equal(await provider.code.mergeBase!(ref, base, head, new AbortController().signal), mergeBase)
})

test('fileText decodes bytedcli file content and review reads reject an unknown head', async () => {
  const { provider } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'file') return success({ file: { Encoding: 'base64', Content: Buffer.from('hello\n世界\n').toString('base64') } })
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    return undefined
  }, args => {
    if (args[0] === 'ListThreads') return rawOk({ Result: { Threads: [] } })
    if (args[0] !== 'GetMergeRequest') return undefined
    return rawOk({ Result: { MergeRequest: { Id: '423001', Versions: [] } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const signal = new AbortController().signal
  assert.equal(await provider.code.fileText(ref, 'head-1', 'a.ts', signal), 'hello\n世界\n')
  const review = await provider.review!.read!(ref, 'head-1', signal)
  assert.equal('threads' in review ? '' : review.code, 'unavailable')
})

test('fetchBriefs avoids statistics, reviewer lists and patch downloads', async () => {
  const actions: string[] = []
  const { provider, calls } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    return undefined
  }, args => {
    if (args[0] !== 'GetMergeRequest' && args[0] !== 'GetMergeRequestMergeability') return undefined
    actions.push(args[0])
    if (args[0] === 'GetMergeRequestMergeability') return rawOk({ Result: { Mergeable: true, Reason: null, ReasonDetail: null } })
    const current = detail()
    return rawOk({ Result: { MergeRequest: {
      ...current.merge_request, Versions: [current.version], ReviewStatus: { Status: 'pending' }, CheckRunSummaryStatus: 'passed',
    } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const result = (await provider.status.briefs!.fetchBriefs([ref], new AbortController().signal)).values().next().value
  if (result === undefined) assert.fail('fetchBriefs returned no result for the requested MR')
  assert.equal('code' in result, false)
  if ('code' in result) assert.fail(result.message)
  assert.equal(result.title, 'fix: retry')
  assert.deepEqual(actions.slice(0, 2).sort(), ['GetMergeRequest', 'GetMergeRequestMergeability'].sort())
  assert.equal(actions[2], 'GetMergeRequest')
  assert.equal(calls.some(args => args.includes('status') || args.includes('files') || args.includes('diff')), false)
})

test('fetchBriefs rejects a head change found by its final version read', async () => {
  let detailReads = 0
  const { provider } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    return undefined
  }, args => {
    if (args[0] === 'GetMergeRequestMergeability') return rawOk({ Result: { Mergeable: true } })
    if (args[0] !== 'GetMergeRequest') return undefined
    detailReads += 1
    const current = detail(detailReads === 1 ? 'head-1' : 'head-2')
    return rawOk({ Result: { MergeRequest: {
      ...current.merge_request, Versions: [current.version], ReviewStatus: { Status: 'pending' }, CheckRunSummaryStatus: 'passed',
    } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const [result] = (await provider.status.briefs!.fetchBriefs([ref], new AbortController().signal)).values()
  assert.ok(result !== undefined && 'code' in result)
  assert.equal('code' in result && result.code, 'stale')
})

test('fetchBriefs rejects a missing MR identity', async () => {
  const { provider } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: '965346' } })
    return undefined
  }, args => {
    if (args[0] === 'GetMergeRequestMergeability') return rawOk({ Result: { Mergeable: true } })
    if (args[0] !== 'GetMergeRequest') return undefined
    const current = detail()
    return rawOk({ Result: { MergeRequest: {
      ...current.merge_request, Id: undefined, Versions: [current.version],
      ReviewStatus: { Status: 'pending' }, CheckRunSummaryStatus: 'passed',
    } } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const [result] = (await provider.status.briefs!.fetchBriefs([ref], new AbortController().signal)).values()
  assert.ok(result !== undefined && 'code' in result)
  assert.equal('code' in result && result.code, 'unavailable')
})

test('mergeBase rejects an empty or unreadable response', async () => {
  const { provider } = harness(args => {
    if (args[1] === 'repo' && args[2] === 'get') return success({ Repository: { Id: 'repo-1' } })
    return undefined
  }, args => {
    if (args[0] !== 'GetMergeBase') return undefined
    return rawOk({ Result: { MergeBaseCommitId: '' } })
  })
  const ref = provider.changeRequestFromUrl(URL)!
  const result = await provider.code.mergeBase!(ref, 'base', 'head', new AbortController().signal)
  assert.equal(typeof result !== 'string' && result.code, 'unavailable')
})
