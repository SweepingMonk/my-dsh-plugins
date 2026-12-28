import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeReview, submitReview } from '../src/review-writes.ts'
import type { ReviewIO } from '../src/review-writes.ts'
import type { CliResult } from '../src/bytedcli.ts'
import type { ChangeRequestRef } from '@deepseek-ai/dsh-experimental-forge/types'

const ref: ChangeRequestRef = {
  repository: { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' }, number: 42,
}

function ok<T>(value: unknown): CliResult<T> { return { ok: true, value: value as T } }
function refused<T>(): CliResult<T> { return { ok: false, failure: { code: 'unavailable', message: 'host refused', unknown: false } } }
function unknown<T>(): CliResult<T> { return { ok: false, failure: { code: 'timeout', message: 'response lost', unknown: true } } }

function fixture(handle: (args: readonly string[]) => CliResult<unknown>, headSha = 'head-1') {
  const calls: string[][] = []
  const json = async <T>(args: readonly string[], _signal: AbortSignal): Promise<CliResult<T>> => {
    const argsCopy = [...args]
    calls.push(argsCopy)
    return await handle(argsCopy) as CliResult<T>
  }
  const io: ReviewIO = {
    version: async () => ok({ mrId: 'mr-42', baseSha: 'base-1', headSha }),
    comments: async (ref, head, signal) => await json(['codebase', 'mr', 'comment', 'list', String(ref.number), '--head', head], signal),
    json,
  }
  return { io, calls }
}

function comments(drafts: string[], head = 'head-1') {
  return {
    merge_request: { Versions: [{ Number: 1, SourceCommitId: head }] },
    total_thread_count: 1,
    threads: [{ Id: 't1', Comments: [{ Id: 'c1' }], DraftComments: drafts.map(Id => ({ Id })) }],
  }
}

test('submit-pending publishes the whole current review at its verified MR version', async () => {
  const { io, calls } = fixture(args => args[3] === 'list' ? ok(comments(['d1', 'd2'])) : ok({ success: true }))
  const result = await writeReview(io, ref, {
    kind: 'submit-pending', headSha: 'head-1', review: 'codebase-drafts:42' as never, event: 'approve', body: 'LGTM',
  }, new AbortController().signal)
  assert.deepEqual(result, { ok: true })
  const review = calls.find(args => args[2] === 'review')!
  assert.ok(review.includes('--mr-id') && review.includes('mr-42'))
  assert.ok(review.includes('--commit-id') && review.includes('head-1'))
  assert.deepEqual(review.slice(review.indexOf('--publish-draft-comments')), ['--publish-draft-comments', 'true', '--body', 'LGTM'])
})

test('discard-pending reports partial deletion and stops immediately', async () => {
  const deletes: string[] = []
  const { io } = fixture(args => {
    if (args[3] === 'list') return ok(comments(['d1', 'd2', 'd3']))
    if (args[3] === 'delete') {
      deletes.push(args[args.indexOf('--id') + 1]!)
      return deletes.length === 2 ? refused() : ok({ success: true })
    }
    return ok({})
  })
  const result = await writeReview(io, ref, {
    kind: 'discard-pending', headSha: 'head-1', review: 'codebase-drafts:42' as never,
  }, new AbortController().signal)
  assert.equal(result.ok, false)
  assert.equal(!result.ok && result.code, 'unknown')
  assert.match(!result.ok ? result.message : '', /deleted 1 of 3/)
  assert.deepEqual(deletes, ['d1', 'd2'])
})

test('a target on another MR is rejected before a mutation', async () => {
  const calls: string[][] = []
  const { io } = fixture(args => {
    calls.push([...args])
    return args[3] === 'list' ? ok({ ...comments([]), threads: [{ Id: 'other-thread', Comments: [] }] }) : ok({})
  })
  const result = await writeReview(io, ref, {
    kind: 'reply', headSha: 'head-1', thread: 't1' as never, body: 'cross-thread', pending: false,
  }, new AbortController().signal)
  assert.equal(result.ok, false)
  assert.equal(calls.some(args => args[2] === 'comment' && args[3] !== 'list'), false)
})

test('new review comments are created and published with head and base pinned', async () => {
  let created = 0
  const { io, calls } = fixture(args => {
    if (args[3] === 'list') return ok(comments([]))
    if (args[3] === 'draft') return ok({ draft_comment: { Id: `new-${++created}` } })
    return ok({ success: true })
  })
  const result = await submitReview(io, ref, {
    kind: 'review', headSha: 'head-1', event: 'request-changes', body: 'fix these',
    comments: [
      { path: 'a.ts', side: 'L', startLine: 1, endLine: 2, body: 'old side' },
      { path: 'b.ts', side: 'R', startLine: 5, endLine: 5, body: 'new side' },
    ],
  }, new AbortController().signal)
  assert.equal(result.ok, true)
  assert.equal(created, 2)
  assert.equal(calls.filter(args => args.includes('--commit-id') && args.includes('head-1')).length, 3)
  assert.equal(calls.some(args => args[3] === 'delete'), false)
  const draft = calls.find(args => args[3] === 'draft')!
  const position = JSON.parse(draft[draft.indexOf('--position-json') + 1]!)
  assert.equal(position.OldCommitId, 'base-1')
  assert.equal(position.NewCommitId, 'head-1')
  assert.equal(position.Side, 'old')
})

test('partial draft creation cleans only newly created drafts', async () => {
  const deleted: string[] = []
  const { io } = fixture(args => {
    if (args[3] === 'list') return ok(comments([]))
    if (args[3] === 'draft') return args.includes('second') ? refused() : ok({ draft_comment: { Id: 'new-1' } })
    if (args[3] === 'delete') { deleted.push(args[args.indexOf('--id') + 1]!); return ok({ success: true }) }
    return ok({})
  })
  const result = await submitReview(io, ref, {
    kind: 'review', headSha: 'head-1', event: 'comment', body: '', comments: [
      { path: 'a.ts', side: 'R', startLine: 1, endLine: 1, body: 'first' },
      { path: 'a.ts', side: 'R', startLine: 2, endLine: 2, body: 'second' },
    ],
  }, new AbortController().signal)
  assert.equal(result.ok, false)
  assert.deepEqual(deleted, ['new-1'])
})

test('an uncertain publish outcome never deletes anything or retries', async () => {
  let list = 0
  const deleted: string[] = []
  const { io } = fixture(args => {
    if (args[3] === 'list') { list += 1; return ok(comments([])) }
    if (args[3] === 'draft') return ok({ draft_comment: { Id: 'new-1' } })
    if (args[2] === 'review') return unknown()
    if (args[3] === 'delete') { deleted.push('deleted'); return ok({ success: true }) }
    return ok({})
  })
  const result = await submitReview(io, ref, {
    kind: 'review', headSha: 'head-1', event: 'approve', body: '',
    comments: [{ path: 'a.ts', side: 'R', startLine: 1, endLine: 1, body: 'one' }],
  }, new AbortController().signal)
  assert.equal(result.ok, false)
  assert.equal(!result.ok && result.code, 'unknown')
  assert.equal(deleted.length, 0)
  assert.equal(list, 1)
  assert.equal(result.ok === false && /response lost/.test(result.message), true)
})

test('a refused publish is cleaned after rereading all new drafts', async () => {
  let publish = 0
  const drafts = new Set<string>()
  const deleted: string[] = []
  const { io } = fixture(args => {
    if (args[3] === 'list') return ok(comments([...drafts]))
    if (args[3] === 'draft') { drafts.add(`d${drafts.size + 1}`); return ok({ draft_comment: { Id: [...drafts].at(-1) } }) }
    if (args[2] === 'review') { publish += 1; return refused() }
    if (args[3] === 'delete') { const id = args[args.indexOf('--id') + 1]!; deleted.push(id); drafts.delete(id); return ok({ success: true }) }
    return ok({})
  })
  const result = await submitReview(io, ref, {
    kind: 'review', headSha: 'head-1', event: 'comment', body: '',
    comments: [
      { path: 'a.ts', side: 'R', startLine: 1, endLine: 1, body: 'one' },
      { path: 'a.ts', side: 'R', startLine: 2, endLine: 2, body: 'two' },
    ],
  }, new AbortController().signal)
  assert.equal(result.ok, false)
  assert.equal(!result.ok && result.code, 'failed')
  assert.deepEqual(deleted, ['d1', 'd2'])
  assert.equal(publish, 1)
})

test('existing pending comments prevent starting an isolated completed review', async () => {
  const { io, calls } = fixture(args => ok(comments(['unrelated'])))
  const result = await submitReview(io, ref, {
    kind: 'review', headSha: 'head-1', event: 'approve', body: '',
    comments: [{ path: 'a.ts', side: 'R', startLine: 1, endLine: 1, body: 'one' }],
  }, new AbortController().signal)
  assert.equal(result.ok, false)
  assert.match(!result.ok ? result.message : '', /existing pending review/)
  assert.equal(calls.some(args => args.includes('draft')), false)
})

test('reply reads only its target thread and revalidates the head before writing', async () => {
  const { io, calls } = fixture(() => ok({ success: true }))
  let versions = 0
  const version = io.version
  io.version = async (...args) => { versions += 1; return await version(...args) }
  io.thread = async () => ok({ Result: { Thread: { CommentableType: 'merge_request', CommentableId: 'mr-42' } } })
  const result = await writeReview(io, ref, {
    kind: 'reply', headSha: 'head-1', thread: 't1' as never, body: 'fixed', pending: false,
  }, new AbortController().signal)
  assert.deepEqual(result, { ok: true })
  assert.equal(versions, 2)
  assert.equal(calls.some(args => args[3] === 'list'), false)
  assert.equal(calls.some(args => args.includes('reply')), true)
})

test('direct comment ownership is checked before any mutation', async () => {
  const { io, calls } = fixture(() => ok({ success: true }))
  io.comment = async () => ok({ Result: { Comment: { CommentableType: 'merge_request', CommentableId: 'other-mr' } } })
  const result = await writeReview(io, ref, {
    kind: 'edit-comment', headSha: 'head-1', comment: 'c1' as never, body: 'updated',
  }, new AbortController().signal)
  assert.equal(result.ok, false)
  assert.equal(calls.some(args => args[3] === 'update'), false)
  assert.equal(calls.some(args => args[3] === 'list'), false)
})
