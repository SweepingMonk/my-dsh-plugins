import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  activityFrom,
  changeRequestFromUrl,
  changeRequestUrl,
  checksFrom,
  descriptionFromDetail,
  repositoryFromRemote,
  reviewDataFrom,
  snapshotFrom,
  stateChangesOf,
  summaryFromSearchItem,
  viewedFilesFrom,
} from '../src/mapping.ts'

const URL = 'https://code.byted.org/team/app/merge_requests/42'

function detail(): Record<string, unknown> {
  return {
    merge_request: {
      Number: 42,
      Title: 'fix: retry',
      Description: 'The retry budget was reset on every attempt.',
      Status: 'open',
      Draft: false,
      CreatedBy: { Username: 'alice', AvatarURL: 'https://example.test/a.png', Type: 'personal' },
      CreatedAt: '2026-12-01T00:00:00Z',
      UpdatedAt: '2026-12-02T00:00:00Z',
      SourceBranchName: 'fix-retry',
      TargetBranchName: 'main',
      MergeMethod: 'rebase_merge',
      SquashCommits: true,
      CurrentUser: { CanUpdate: true, CanApprove: true },
      Versions: [
        { Number: 1, SourceCommitId: 'old-head', BaseCommitId: 'old-base' },
        { Number: 2, SourceCommitId: 'head-2', BaseCommitId: 'base-2' },
      ],
      URL,
      Labels: [{ Name: 'bug', Color: '#12ab34' }],
    },
    version: { Number: 2, SourceCommitId: 'head-2', BaseCommitId: 'base-2' },
  }
}

test('URL and remote parsing only accepts code.byted.org merge requests', () => {
  const ref = changeRequestFromUrl(`${URL}/`)
  assert.deepEqual(ref, {
    repository: { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' },
    number: 42,
  })
  assert.equal(changeRequestUrl(ref!), URL)
  assert.equal(changeRequestFromUrl('https://github.com/team/app/pull/42'), undefined)
  assert.equal(changeRequestFromUrl('http://code.byted.org/team/app/merge_requests/42'), undefined)
  assert.equal(changeRequestFromUrl('https://code.byted.org/team/app/merge_requests/nope'), undefined)

  const nested = changeRequestFromUrl('https://code.byted.org/group/sub/app/merge_requests/7')
  assert.equal(nested?.repository.owner, 'group/sub')
  assert.equal(nested?.repository.name, 'app')

  assert.deepEqual(repositoryFromRemote('git@code.byted.org:team/app.git'), {
    forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app',
  })
  assert.deepEqual(repositoryFromRemote('https://code.byted.org/team/app.git'), {
    forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app',
  })
  assert.deepEqual(repositoryFromRemote('ssh://git@code.byted.org/team/app'), {
    forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app',
  })
  assert.equal(repositoryFromRemote('git@github.com:team/app.git'), undefined)
})

test('search item maps to a reviewer summary', () => {
  const summary = summaryFromSearchItem({
    Number: 42,
    URL,
    Title: 'fix: retry',
    Status: 'open',
    Draft: false,
    CreatedBy: { Username: 'alice', AvatarURL: 'https://example.test/a.png', Type: 'personal' },
    CreatedAt: '2026-12-01T00:00:00Z',
    UpdatedAt: '2026-12-02T00:00:00Z',
    CheckRunSummaryStatus: 'failed',
    ReviewStatus: { Status: 'pending' },
    Versions: [{ Number: 1, SourceCommitId: 'head-1' }],
  }, 'viewer')

  assert.equal(summary?.ref.number, 42)
  assert.equal(summary?.author?.login, 'alice')
  assert.equal(summary?.headSha, 'head-1')
  assert.equal(summary?.checksRollup, 'failure')
  assert.equal(summary?.reviewDecision, 'review-required')
  assert.deepEqual(summary?.viewerRequest, { team: null })
  assert.equal(summary?.draft, false)
})

test('search summaries use branch head before versions and reject an unknown head', () => {
  const item = {
    Number: 42, URL, Title: 'fix: retry', Status: 'open', Draft: false,
    CreatedBy: { Username: 'alice' }, CreatedAt: '2026-12-01T00:00:00Z', UpdatedAt: '2026-12-02T00:00:00Z',
  }
  assert.equal(summaryFromSearchItem({
    ...item, SourceBranch: { Commit: { Id: 'branch-head' } }, Versions: [{ Number: 1, SourceCommitId: 'version-head' }],
  }, 'viewer')?.headSha, 'branch-head')
  assert.equal(summaryFromSearchItem({ ...item, Versions: [{ Number: 1, SourceCommitId: 'version-head' }] }, 'viewer')?.headSha, 'version-head')
  assert.equal(summaryFromSearchItem({ ...item, SourceBranch: { Commit: { Id: 'branch-head' } } }, 'viewer')?.headSha, 'branch-head')
  assert.equal(summaryFromSearchItem(item, 'viewer'), undefined)
})

test('snapshot fills available fields and leaves unavailable capabilities false', () => {
  const snapshot = snapshotFrom({
    ref: changeRequestFromUrl(URL)!,
    detail: detail(),
    status: {
      mergeability: { mergeable: true },
      review: { status: 'pending', approved_by: [], disapproved_by: [] },
      check_runs: {
        summary: 'all_passed', truncated: false,
        items: [{ name: 'unit', status: 'completed', conclusion: 'succeeded', details_url: 'https://example.test/check' }],
      },
      threads: { unresolved_count: 3 },
    },
    reviewers: { reviewers: [{ Username: 'bob', AvatarURL: null, Type: 'personal', RequiredApprover: true }] },
    additions: 4,
    deletions: 2,
  })

  assert.equal(snapshot?.headSha, 'head-2')
  assert.equal(snapshot?.baseSha, 'base-2')
  assert.equal(snapshot?.additions, 4)
  assert.equal(snapshot?.mergeReady, true)
  assert.equal(snapshot?.mergeability, 'mergeable')
  assert.equal(snapshot?.reviewDecision, 'review-required')
  assert.equal(snapshot?.reviewers[0]?.login, 'bob')
  assert.equal(snapshot?.reviewers[0]?.codeOwner, true)
  assert.equal(snapshot?.checks[0]?.state, 'success')
  assert.equal(snapshot?.checksRollup, 'success')
  assert.equal(snapshot?.unresolvedThreads, 3)
  assert.deepEqual(snapshot?.stateChanges, ['draft', 'close'])
  assert.deepEqual(snapshot?.mergeMethods, ['squash', 'rebase'])
  assert.equal(snapshot?.canRequestReviews, true)
  assert.equal(snapshot?.closingIssuesTruncated, true)
})

test('description and state changes map from detail', () => {
  const description = descriptionFromDetail(detail())
  assert.equal(description?.body, 'The retry budget was reset on every attempt.')
  assert.deepEqual(description?.labels, [{ name: 'bug', color: '12ab34' }])
  assert.deepEqual(stateChangesOf('open', true), ['ready', 'close'])
  assert.deepEqual(stateChangesOf('closed', false), ['reopen'])
  assert.deepEqual(stateChangesOf('merged', false), [])
})

test('multi-commit snapshots retain their source ref without enabling rebase', () => {
  const multi = detail()
  multi.merge_request = {
    ...(multi.merge_request as Record<string, unknown>),
    SourceBranchName: null,
    SourceRepoId: null,
    DivergedCommitsCount: 1,
  }
  multi.version = { ...(multi.version as Record<string, unknown>), SourceRef: 'refs/merge-requests/66/166/18' }
  const sources = {
    ref: changeRequestFromUrl(URL)!,
    detail: multi,
    repository: { CurrentUser: { CanWrite: true } },
    additions: 0,
    deletions: 0,
  }
  const snapshot = snapshotFrom(sources)
  assert.equal(snapshot?.headBranch, 'refs/merge-requests/66/166/18')
  assert.equal(snapshot?.headSha, 'head-2')
  assert.deepEqual(snapshot?.branchUpdates, [])

  const noRef = {
    ...multi,
    version: { ...(multi.version as Record<string, unknown>), SourceRef: undefined },
  }
  assert.equal(snapshotFrom({ ...sources, detail: noRef })?.headBranch, 'head-2')
})

test('checks map from compact status items', () => {
  const checks = checksFrom({
    check_runs: {
      items: [
        { name: 'unit', status: 'completed', conclusion: 'succeeded', updated_at: '2026-12-01T01:00:00Z' },
        { name: 'lint', status: 'in_progress', conclusion: null, details_url: 'https://example.test/lint' },
        { name: 'it', status: 'completed', conclusion: 'failed' },
        { name: 'analysis', status: 'completed', conclusion: 'warning' },
      ],
    },
  })
  assert.deepEqual(checks.map(check => check.state), ['success', 'pending', 'failure', 'failure'])
  assert.equal(checks[1]?.completedAt, null)
  assert.equal(checks[2]?.completedAt, null)
})

test('checks preserve only dynamic rerun operations, not cancel or refresh', () => {
  const checks = checksFrom({ check_runs: { items: [
    { Id: 'check-1', Name: 'ci', Status: 'completed', Conclusion: 'failed',
      Operations: [{ Id: 'cancel', Label: 'Cancel' }, { Id: 're-run-job', Label: 'Rerun' }] },
  ] } })
  assert.equal(checks[0]?.rerun, JSON.stringify(['check-1', 're-run-job']))
})

test('the check rollup does not treat incomplete or unknown checks as success', () => {
  const passed = { name: 'unit', status: 'completed', conclusion: 'succeeded' }
  const unknown = { name: 'unknown', status: 'completed', conclusion: null }
  const failed = { name: 'lint', status: 'completed', conclusion: 'failed' }
  const running = { name: 'build', status: 'in_progress', conclusion: null }
  for (const [summary, truncated, items, expected] of [
    ['partial', true, [passed], 'none'],
    ['unknown', false, [passed, unknown], 'none'],
    ['all_passed', true, [passed], 'none'],
    ['partial', true, [passed, failed], 'failure'],
    ['running', true, [running], 'pending'],
    ['all_passed', false, [passed], 'success'],
  ] as const) {
    const snapshot = snapshotFrom({
      ref: changeRequestFromUrl(URL)!, detail: detail(), additions: 0, deletions: 0,
      status: { check_runs: { summary, truncated, items } },
    })
    assert.equal(snapshot?.checksRollup, expected, summary)
    assert.equal(snapshot?.checksTruncated, truncated, summary)
  }
})

test('review threads map anchors, drafts and permissions from comment list', () => {
  const comments = {
    merge_request: { Versions: [{ Number: 1, SourceCommitId: 'head-1' }] },
    total_thread_count: 2,
    threads: [
      {
        Id: 't1', Status: 'open', Outdated: false,
        Positions: [
          { Side: 'new', NewCommitId: 'older', Path: 'a.ts', StartLine: 5, EndLine: 6 },
          { Side: 'new', NewCommitId: 'head-1', Path: 'a.ts', StartLine: 8, EndLine: 9 },
        ],
        Comments: [{ Id: 'c1', Content: 'look here', CreatedAt: '2026-12-01T00:00:00Z', CreatedBy: { Username: 'bob' }, CurrentUser: { CanUpdate: false, CanDelete: false } }],
        DraftComments: [{ Id: 'd1', Content: 'pending reply', CreatedAt: '2026-12-01T01:00:00Z', CreatedBy: { Username: 'viewer' } }],
        CurrentUser: { CanUpdate: true }, TruncatedDiff: { RawPatch: '@@ -8 +8 @@\n-old\n+new' },
      },
      {
        Id: 't2', Status: 'resolved', Outdated: true,
        Positions: [{ Side: 'old', NewCommitId: 'older', Path: 'b.ts', StartLine: 1, EndLine: 1 }],
        Comments: [{ Id: 'c2', Content: 'old', CreatedAt: '2026-12-01T00:00:00Z' }],
        CurrentUser: { CanUpdate: false },
      },
    ],
  }
  const data = reviewDataFrom({ ref: changeRequestFromUrl(URL)!, headSha: 'head-1', comments, viewer: 'viewer' })
  assert.equal(data?.threads.length, 2)
  assert.equal(data?.truncated, false)
  assert.equal(data?.pendingReview?.comments, 1)
  assert.equal(data?.viewerCanReview, true)
  assert.deepEqual(data?.reviewEvents, ['comment', 'approve', 'request-changes'])
  const [open, resolved] = data!.threads
  assert.equal(open?.current?.startLine, 8)
  assert.equal(open?.original?.commit, 'older')
  assert.equal(open?.diffHunk, '@@ -8 +8 @@\n-old\n+new')
  assert.equal(open?.comments.length, 2)
  assert.equal(open?.comments[1]?.pending, true)
  assert.equal(resolved?.current, null)
  assert.equal(resolved?.resolved, true)
  assert.equal(resolved?.side, 'L')
})

test('viewed files and activity map from CLI payloads', () => {
  assert.deepEqual(viewedFilesFrom({ files: [{ path: 'a.ts', viewed: true }, { path: 'b.ts', viewed: false }] }, 'head-1'), {
    headSha: 'head-1', files: { 'a.ts': 'viewed', 'b.ts': 'unviewed' }, truncated: false,
  })
  const activity = activityFrom({
    event_count: 3,
    events: [
      { Type: 'merge_request_reviewed', CreatedAt: '2026-12-02T00:00:00Z', Author: { Username: 'bob' }, ReviewStatus: 'approved', Content: null },
      { Type: 'merge_request_pushed', CreatedAt: '2026-12-01T00:00:00Z', Author: { Username: 'alice' } },
    ],
  })
  assert.equal(activity?.items.length, 2)
  assert.equal(activity?.items[0]?.kind, 'other')
  assert.equal(activity?.items[1]?.kind, 'review')
  assert.equal((activity?.items[1] as { verdict: string }).verdict, 'approved')
  assert.equal(activity?.truncated, true)
})

test('viewer verdict and reviewer outcomes drive the official hints instead of a blanket pending badge', () => {
  const summary = summaryFromSearchItem({
    Number: 9, URL: 'https://code.byted.org/team/app/merge_requests/9', Title: 'approved', Status: 'open', Draft: false,
    CreatedAt: '2026-12-01T00:00:00Z', UpdatedAt: '2026-12-02T00:00:00Z',
    Versions: [{ Number: 1, SourceCommitId: 'head-9' }],
    ReviewStatus: {
      Status: 'pending',
      ApprovedBy: [{ Username: 'bob' }],
      EffectiveReviews: [{ Status: 'approved', CommitId: 'head-9', CreatedAt: '2026-12-02T00:00:00Z', CreatedBy: { Username: 'viewer' } }],
    },
  }, 'viewer')
  assert.deepEqual(summary?.viewerReview, { verdict: 'approved', reviewedSha: 'head-9' })

  const snapshot = snapshotFrom({
    ref: changeRequestFromUrl(URL)!,
    detail: detail(),
    additions: 0,
    deletions: 0,
    status: {
      mergeability: { mergeable: false, reason: 'thread_unresolved' },
      review: { status: 'pending', approved_by: [{ Username: 'bob' }], disapproved_by: [] },
      check_runs: { summary: 'all_passed', items: [], truncated: false },
      threads: { unresolved_count: 1 },
    },
    reviewers: { reviewers: [{ Username: 'bob' }, { Username: 'carol' }] },
  })
  // Not a conflict: the changed lines can merge into the base, but other merge rules keep mergeReady false.
  assert.equal(snapshot?.mergeability, 'mergeable')
  assert.equal(snapshot?.mergeReady, false)
  const bob = snapshot?.reviewers.find(reviewer => reviewer.login === 'bob')
  const carol = snapshot?.reviewers.find(reviewer => reviewer.login === 'carol')
  assert.equal(bob?.requested, false)
  assert.equal(bob?.verdict, 'approved')
  assert.equal(carol?.requested, true)
  assert.equal(carol?.verdict, null)
})

test('rebase is offered only for a divergent same-repository source with write permission', () => {
  const source = detail()
  const mr = source.merge_request as Record<string, unknown>
  mr.DivergedCommitsCount = 1
  mr.SourceRepoId = 'repo-1'
  mr.TargetRepoId = 'repo-1'
  const read = () => snapshotFrom({
    ref: changeRequestFromUrl(URL)!, detail: source,
    status: {
      mergeability: { mergeable: true }, review: { status: 'pending', approved_by: [], disapproved_by: [] },
      check_runs: { summary: 'no_checks', truncated: false, items: [] }, threads: { unresolved_count: 0 },
    },
    repository: { CurrentUser: { CanWrite: true } }, additions: 0, deletions: 0,
  })
  assert.deepEqual(read()?.branchUpdates, ['rebase'])
  mr.TargetRepoId = 'fork'
  assert.deepEqual(read()?.branchUpdates, [])
  mr.TargetRepoId = 'repo-1'
  delete mr.SourceRepoId
  assert.deepEqual(read()?.branchUpdates, [])
})
