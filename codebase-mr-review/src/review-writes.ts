import type {
  ChangeRequestRef, ForgeFailure, ForgeReviewEvent, ForgeReviewRequest, ForgeReviewResult,
  ForgeReviewWrite, ForgeReviewWriteResult,
} from '@deepseek-ai/dsh-experimental-forge/types'
import type { Bytedcli, CliFailure, CliResult } from './bytedcli.ts'
import { reviewFailure, unavailable } from './failures.ts'
import { changeRequestUrl, isRecord, latestVersion, lineCommentPosition, repoPathOf, type JsonRecord } from './mapping.ts'

export interface ReviewVersion {
  readonly mrId: string
  readonly baseSha: string
  readonly headSha: string
}

export interface ReviewIO {
  version(ref: ChangeRequestRef, signal: AbortSignal): Promise<CliResult<ReviewVersion>>
  comments(ref: ChangeRequestRef, headSha: string, signal: AbortSignal): Promise<CliResult<JsonRecord>>
  thread?(ref: ChangeRequestRef, id: string, signal: AbortSignal): Promise<CliResult<unknown>>
  comment?(ref: ChangeRequestRef, id: string, signal: AbortSignal): Promise<CliResult<unknown>>
  json(args: readonly string[], signal: AbortSignal): Promise<CliResult<unknown>>
}

type Refusal = Extract<ForgeReviewWriteResult, { readonly ok: false }>

function failure(message: string): Refusal {
  return { ok: false, code: 'failed', message }
}

function cliFailure(failure: CliFailure): Refusal {
  return reviewFailure(failure)
}

function forgeFailure(failure: ForgeFailure): Refusal {
  return { ok: false, code: failure.code === 'stale' ? 'stale' : 'failed', message: failure.message }
}

function flag(event: ForgeReviewEvent): string {
  return event === 'approve' ? '--approve' : event === 'request-changes' ? '--request-changes' : '--comment'
}

export function pendingReviewId(ref: ChangeRequestRef): string {
  return `codebase-drafts:${ref.number}`
}

async function versionAt(io: ReviewIO, ref: ChangeRequestRef, headSha: string, signal: AbortSignal): Promise<ReviewVersion | Refusal> {
  const result = await io.version(ref, signal)
  if (!result.ok) return cliFailure(result.failure)
  if (result.value.headSha.toLowerCase() !== headSha.toLowerCase()) {
    return { ok: false, code: 'stale', message: `The merge request head moved from ${headSha} to ${result.value.headSha}` }
  }
  return result.value
}

interface ThreadData {
  readonly threads: readonly JsonRecord[]
  readonly drafts: readonly string[]
  readonly truncated: boolean
}

function threadsOf(value: JsonRecord): ThreadData | Refusal {
  if (!Array.isArray(value.threads)) return failure('Codebase returned no review threads')
  const threads: JsonRecord[] = []
  const drafts: string[] = []
  for (const raw of value.threads) {
    if (!isRecord(raw)) return failure('Codebase returned a malformed review thread')
    threads.push(raw)
    if (raw.DraftComments !== undefined && raw.DraftComments !== null && !Array.isArray(raw.DraftComments)) {
      return failure('Codebase returned malformed pending comments')
    }
    for (const draft of Array.isArray(raw.DraftComments) ? raw.DraftComments : []) {
      if (!isRecord(draft) || typeof draft.Id !== 'string' || draft.Id === '') return failure('Codebase returned a draft without an identity')
      drafts.push(draft.Id)
    }
  }
  const total = typeof value.total_thread_count === 'number' && Number.isSafeInteger(value.total_thread_count)
    ? value.total_thread_count : undefined
  return { threads, drafts, truncated: total !== undefined && total > threads.length }
}

async function commentsAt(io: ReviewIO, ref: ChangeRequestRef, headSha: string, signal: AbortSignal): Promise<ThreadData | Refusal> {
  const comments = await io.comments(ref, headSha, signal)
  if (!comments.ok) return cliFailure(comments.failure)
  if (!isRecord(comments.value)) return failure('Codebase returned no review response')
  if (!isRecord(comments.value.merge_request)) return failure('Codebase returned no merge request with its review threads')
  const head = latestVersion(comments.value.merge_request)?.SourceCommitId
  if (typeof head !== 'string') return failure('Codebase did not prove the head of its review threads')
  if (head.toLowerCase() !== headSha.toLowerCase()) {
    return { ok: false, code: 'stale', message: `The merge request head moved from ${headSha} to ${head}` }
  }
  return threadsOf(comments.value)
}

function done(result: CliResult<unknown>): ForgeReviewWriteResult {
  return result.ok ? { ok: true } : cliFailure(result.failure)
}

function deletionConfirmed(result: CliResult<unknown>): boolean | undefined {
  if (!result.ok) return undefined
  return isRecord(result.value) && result.value.success === true
}

/** Best-effort deletion only of drafts this submission just created. Never hides an unconfirmed deletion. */
async function rollback(
  io: ReviewIO, ref: ChangeRequestRef, ids: readonly string[], cause: Refusal, signal: AbortSignal,
): Promise<Refusal> {
  let left = 0
  for (const id of ids) {
    const deleted = deletionConfirmed(await io.json(['codebase', 'mr', 'comment', 'delete', '-R', repoPathOf(ref), '--id', id], signal))
    if (deleted !== true) left += 1
  }
  return left === 0 ? cause : { ok: false, code: 'unknown',
    message: `${cause.message}; ${left} new pending ${left === 1 ? 'comment' : 'comments'} may remain. Check the MR before retrying.` }
}

async function publish(
  io: ReviewIO, ref: ChangeRequestRef, version: ReviewVersion, headSha: string,
  event: ForgeReviewEvent, body: string, drafts: boolean, signal: AbortSignal,
): Promise<CliResult<unknown>> {
  const args = [
    'codebase', 'mr', 'review', '-R', repoPathOf(ref), '--mr-id', version.mrId, '--commit-id', headSha,
    flag(event), '--publish-draft-comments', String(drafts),
  ]
  if (body !== '') args.push('--body', body)
  return await io.json(args, signal)
}

export async function writeReview(
  io: ReviewIO, ref: ChangeRequestRef, write: ForgeReviewWrite, signal: AbortSignal,
): Promise<ForgeReviewWriteResult> {
  const version = await versionAt(io, ref, write.headSha, signal)
  if ('ok' in version) return version
  const url = changeRequestUrl(ref)
  const repo = repoPathOf(ref)
  if (write.kind === 'add-pending') {
    const position = JSON.stringify(lineCommentPosition(write.comment, write.headSha, version.baseSha))
    return done(await io.json([
      'codebase', 'mr', 'comment', 'draft', url, '--body', write.comment.body,
      '--commit-id', write.headSha, '--position-json', position,
    ], signal))
  }
  if (write.kind === 'submit-pending' || write.kind === 'discard-pending') {
    const listed = await commentsAt(io, ref, write.headSha, signal)
    if ('ok' in listed) return listed
    if (write.review !== pendingReviewId(ref) || listed.drafts.length === 0) return failure('This is no longer the signed-in user\'s pending review')
    if (listed.truncated) return failure('The pending review is only partially read; refresh it before changing it')
    if (write.kind === 'submit-pending') return done(await publish(io, ref, version, write.headSha, write.event, write.body, true, signal))
    for (const [index, id] of listed.drafts.entries()) {
      const result = deletionConfirmed(await io.json(['codebase', 'mr', 'comment', 'delete', '-R', repo, '--id', id], signal))
      if (result !== true) {
        return index === 0 ? { ok: false, code: 'unknown', message: `Codebase did not confirm deletion of draft ${id}` }
          : { ok: false, code: 'unknown', message: `Codebase deleted ${index} of ${listed.drafts.length} pending comments; check before retrying draft ${id}` }
      }
    }
    return { ok: true }
  }
  if (write.kind === 'reply' || write.kind === 'resolve') {
    if (io.thread !== undefined) {
      const owned = await io.thread(ref, write.thread, signal)
      if (!owned.ok) return cliFailure(owned.failure)
      const result = isRecord(owned.value) && isRecord(owned.value.Result) ? owned.value.Result : undefined
      const thread = isRecord(result?.Thread) ? result.Thread : undefined
      if (thread?.CommentableType !== 'merge_request' || thread.CommentableId !== version.mrId) {
        return failure('The review thread is not on this merge request')
      }
      const current = await versionAt(io, ref, write.headSha, signal)
      if ('ok' in current) return current
    } else {
      const listed = await commentsAt(io, ref, write.headSha, signal)
      if ('ok' in listed) return listed
      if (!listed.threads.some(thread => thread.Id === write.thread)) return failure('The review thread is not on this merge request')
    }
  }
  if (write.kind === 'reply') {
    return done(await io.json([
      'codebase', 'mr', 'comment', write.pending ? 'draft' : 'reply', url, '--thread-id', write.thread,
      '--body', write.body, ...write.pending ? ['--commit-id', write.headSha] : [],
    ], signal))
  }
  if (write.kind === 'resolve') {
    return done(await io.json(['codebase', 'mr', 'comment', write.resolved ? 'resolve' : 'unresolve', '-R', repo, '--id', write.thread], signal))
  }
  if (io.comment !== undefined) {
    const owned = await io.comment(ref, write.comment, signal)
    if (!owned.ok) return cliFailure(owned.failure)
    const result = isRecord(owned.value) && isRecord(owned.value.Result) ? owned.value.Result : undefined
    const comment = isRecord(result?.Comment) ? result.Comment : isRecord(result?.DraftComment) ? result.DraftComment : undefined
    if (comment?.CommentableType !== 'merge_request' || comment.CommentableId !== version.mrId) {
      return failure('The review comment is not on this merge request')
    }
    const current = await versionAt(io, ref, write.headSha, signal)
    if ('ok' in current) return current
  } else {
    const listed = await commentsAt(io, ref, write.headSha, signal)
    if ('ok' in listed) return listed
    const owned = listed.threads.some(thread =>
      [...(Array.isArray(thread.Comments) ? thread.Comments : []), ...(Array.isArray(thread.DraftComments) ? thread.DraftComments : [])]
        .some(comment => isRecord(comment) && comment.Id === write.comment))
    if (!owned) return failure('The review comment is not on this merge request')
  }
  if (write.kind === 'edit-comment') {
    return done(await io.json(['codebase', 'mr', 'comment', 'update', '-R', repo, '--id', write.comment, '--body', write.body], signal))
  }
  const deleted = deletionConfirmed(await io.json(['codebase', 'mr', 'comment', 'delete', '-R', repo, '--id', write.comment], signal))
  return deleted === true ? { ok: true } : { ok: false, code: 'unknown', message: `Codebase did not confirm deletion of comment ${write.comment}` }
}

export async function submitReview(
  io: ReviewIO, ref: ChangeRequestRef, request: ForgeReviewRequest, signal: AbortSignal,
): Promise<ForgeReviewResult> {
  const version = await versionAt(io, ref, request.headSha, signal)
  if ('ok' in version) return version
  const url = changeRequestUrl(ref)
  if (request.kind === 'comment') {
    const result = await io.json([
      'codebase', 'mr', 'comment', 'create', url, '--body', request.comment.body,
      '--path', request.comment.path, '--side', request.comment.side === 'L' ? 'old' : 'new',
      '--start-line', String(request.comment.startLine), '--end-line', String(request.comment.endLine),
      '--old-commit-id', version.baseSha, '--new-commit-id', request.headSha,
    ], signal)
    return result.ok ? { ok: true, url } : cliFailure(result.failure)
  }
  if (request.comments.length === 0) {
    if (request.event === 'comment' && request.body.trim() === '') return failure('A comment review needs a summary or inline comments')
    const result = await publish(io, ref, version, request.headSha, request.event, request.body, false, signal)
    return result.ok ? { ok: true, url } : cliFailure(result.failure)
  }
  const listed = await commentsAt(io, ref, request.headSha, signal)
  if ('ok' in listed) return listed
  if (listed.truncated) return failure('Review threads are only partially read; refresh before writing a complete review')
  if (listed.drafts.length > 0) return failure('Submit or discard your existing pending review before starting a completed review with new comments')
  const created: string[] = []
  for (const comment of request.comments) {
    const position = JSON.stringify(lineCommentPosition(comment, request.headSha, version.baseSha))
    const result = await io.json([
      'codebase', 'mr', 'comment', 'draft', url, '--body', comment.body,
      '--commit-id', request.headSha, '--position-json', position,
    ], signal)
    const id = result.ok && isRecord(result.value) && isRecord(result.value.draft_comment)
      ? result.value.draft_comment.Id : undefined
    if (result.ok && typeof id === 'string' && id !== '') created.push(id)
    else return await rollback(io, ref, created,
      result.ok ? { ok: false, code: 'unknown', message: 'Codebase created a draft but returned no ID' } : cliFailure((result as { ok: false; failure: CliFailure }).failure), signal)
  }
  const published = await publish(io, ref, version, request.headSha, request.event, request.body, true, signal)
  if (published.ok) return { ok: true, url }
  const cause = cliFailure((published as { ok: false; failure: CliFailure }).failure)
  if (cause.code === 'unknown') return cause
  const remaining = await commentsAt(io, ref, request.headSha, signal)
  // An explicit refusal can follow a partial publication. Do not clean up unless every new draft is still private.
  if ('ok' in remaining || !created.every(id => remaining.drafts.includes(id))) {
    return { ok: false, code: 'unknown', message: `${cause.message}; Codebase may have published this review. Check it before retrying.` }
  }
  return await rollback(io, ref, created, cause, signal)
}
