/**
 * The code.byted.org ForgeProvider. Every read and write is a bytedcli invocation; all state is derived from bytedcli
 * and the Forge registry. No session events or persistent files are written by this module.
 */

import { changeRequestKey } from '@deepseek-ai/dsh-experimental-forge'
import type {
  ChangeRequestBrief,
  ChangeRequestKey,
  ChangeRequestRef,
  ChangeRequestSnapshot,
  ChangeRequestSummary,
  ForgeActionFailure,
  ForgeFailure,
  ForgeProvider,
  ForgeReviewData,
  ForgeViewerFilter,
  ForgeViewerList,
  ForgeViewerQuery,
  ForgeViewedFiles,
} from '@deepseek-ai/dsh-experimental-forge/types'
import type { Bytedcli, CliResult } from './bytedcli.ts'
import { actionFailure as toActionFailure, forgeFailure as toForgeFailure } from './failures.ts'
import { readCompleteChecks, rerunChecks as rerunCodebaseChecks } from './checks.ts'
import { compareCommits, readCommits } from './commits.ts'
import {
  requestReviews as requestCodebaseReviews, reviewerCandidates as codebaseReviewerCandidates,
  setAutoMerge as setCodebaseAutoMerge, updateBranch as updateCodebaseBranch,
} from './overview.ts'
import {
  submitReview as submitCodebaseReview, writeReview as writeCodebaseReview, type ReviewIO,
} from './review-writes.ts'
import {
  activityFrom,
  BASE_URL,
  briefOf,
  changeRequestFromUrl,
  changeRequestUrl,
  descriptionFromDetail,
  FORGE,
  HOST,
  isRecord,
  latestVersion,
  repoPathOf,
  repositoryFromRemote,
  reviewDataFrom,
  snapshotFrom,
  summaryFromSearchItem,
  viewedFilesFrom,
  type JsonRecord,
} from './mapping.ts'
import { buildPatch } from './patch.ts'

type ActionFailure = ForgeActionFailure

interface Comparison {
  readonly number: number
  readonly baseSha: string
  readonly headSha: string
}

interface LineStats {
  readonly additions: number
  readonly deletions: number
}

/** The GitLab-like MR version: recorded merge base, target tip, source head and owning IDs. */
export interface VersionInfo {
  readonly detail: JsonRecord
  readonly mr: JsonRecord
  readonly version: JsonRecord
  readonly mrId: string
  readonly repositoryId: string
  readonly sourceRepoId?: string
  readonly headSha: string
  readonly baseSha: string
  readonly targetSha?: string
  readonly expectedCommits?: number
}

type ReadResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: ForgeFailure }

export interface CodebaseProviderOptions {
  readonly cli: Bytedcli
  readonly maxViewerItems: number
  /** Test seam for the short viewer-login cache. */
  readonly now?: () => number
  readonly viewerCacheMs?: number
  readonly maxFetchConcurrency?: number
}

 // Keep repository status, merge-request version, and action failures in their own modules.
function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

function comparisonOf(version: unknown): Comparison | undefined {
  if (!isRecord(version)) return undefined
  const { Number: number, BaseCommitId: baseSha, SourceCommitId: headSha } = version
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return undefined
  if (!isString(baseSha) || baseSha.trim() === '' || !isString(headSha) || headSha.trim() === '') return undefined
  return { number, baseSha, headSha }
}

/** `mr files`/`mr diff` can fall back to the latest version even when `--version` was passed. */
function verifyComparison(
  data: JsonRecord,
  expected: Pick<Comparison, 'headSha'> & Partial<Comparison>,
  command: 'files' | 'diff',
): ForgeFailure | undefined {
  const version = comparisonOf(data.version)
  const range = data.range
  if (version === undefined || !isRecord(range) || range.from !== version.baseSha || range.to !== version.headSha) {
    return { code: 'unavailable', message: `bytedcli mr ${command} returned no consistent merge request version and commit range` }
  }
  if (version.headSha !== expected.headSha || (expected.baseSha !== undefined && version.baseSha !== expected.baseSha)
    || (expected.number !== undefined && version.number !== expected.number)) {
    return { code: 'stale', message: 'The merge request version or comparison range changed' }
  }
  // For an explicitly selected version, the CLI may have returned a valid historical range. When its MR record
  // also identifies a newer version, do not publish the historical counts as a new snapshot of the current MR.
  const latest = comparisonOf(latestVersion(data.merge_request))
  if (latest !== undefined && (latest.number !== version.number || latest.baseSha !== version.baseSha || latest.headSha !== version.headSha)) {
    return { code: 'stale', message: 'The merge request moved past the version this read named' }
  }
  return undefined
}

function isLineCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Encode each path segment for a web URL while keeping slashes. */
function encodePath(path: string): string {
  return path.split('/').map(segment => encodeURIComponent(segment)).join('/')
}

function encodeRepo(ref: ChangeRequestRef): string {
  return `${ref.repository.owner.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(ref.repository.name)}`
}

export function createCodebaseProvider(options: CodebaseProviderOptions): ForgeProvider {
  const { cli } = options
  const now = options.now ?? Date.now
  const viewerCacheMs = options.viewerCacheMs ?? 300_000
  const maxFetchConcurrency = options.maxFetchConcurrency ?? 4

  let viewerCache: { readonly login: string; readonly expiresAt: number } | undefined
  /** Successful line counts only, keyed by the comparison inputs so a base change invalidates them. */
  const statsCache = new Map<string, LineStats>()

  async function viewerLogin(signal: AbortSignal): Promise<CliResult<string>> {
    if (viewerCache !== undefined && now() < viewerCache.expiresAt) {
      return { ok: true, value: viewerCache.login }
    }
    const result = await cli.json<unknown>(['codebase', 'user', 'get', '@me'], signal)
    if (!result.ok) return result
    const data = isRecord(result.value) ? result.value : undefined
    const user = isRecord(data?.User) ? data.User : undefined
    const login = user !== undefined && isString(user.Username) ? user.Username : undefined
    if (login === undefined) {
      return { ok: false, failure: { code: 'unavailable', message: 'bytedcli user get returned no username', unknown: false } }
    }
    viewerCache = { login, expiresAt: now() + viewerCacheMs }
    return { ok: true, value: login }
  }

  async function runJson<T>(args: readonly string[], signal: AbortSignal): Promise<CliResult<T>> {
    const result = await cli.json<T>(args, signal)
    if (!result.ok && (result.failure.code === 'unauthenticated' || result.failure.code === 'missing')) viewerCache = undefined
    return result
  }

  async function versionInfo(ref: ChangeRequestRef, signal: AbortSignal): Promise<CliResult<VersionInfo>> {
    const result = await runJson<unknown>(['codebase', 'mr', 'get', changeRequestUrl(ref)], signal)
    if (!result.ok) return result
    if (!isRecord(result.value) || !isRecord(result.value.merge_request)) {
      return { ok: false, failure: { code: 'unavailable', message: 'bytedcli mr get returned no merge request', unknown: false } }
    }
    const mr = result.value.merge_request
    const version = isRecord(result.value.version) ? result.value.version : latestVersion(mr)
    const headSha = version?.SourceCommitId
    const baseSha = version?.BaseCommitId
    const mrId = mr.Id
    const repositoryId = mr.TargetRepoId
    if (!isRecord(version) || !isString(headSha) || !isString(baseSha) || !isString(mrId) || !isString(repositoryId)) {
      return { ok: false, failure: { code: 'unavailable', message: 'bytedcli mr get returned no complete MR version or identity', unknown: false } }
    }
    return { ok: true, value: {
      detail: result.value, mr, version, mrId, repositoryId, headSha, baseSha,
      ...(isString(mr.SourceRepoId) ? { sourceRepoId: mr.SourceRepoId } : {}),
      ...(isString(version.TargetCommitId) ? { targetSha: version.TargetCommitId } : {}),
      ...(Number.isSafeInteger(mr.CommitsCount) && (mr.CommitsCount as number) >= 0 ? { expectedCommits: mr.CommitsCount as number } : {}),
    } }
  }

  async function lineStatsFor(ref: ChangeRequestRef, comparison: Comparison, signal: AbortSignal): Promise<ReadResult<LineStats>> {
    signal.throwIfAborted()
    const key = JSON.stringify([changeRequestKey(ref), comparison.baseSha, comparison.headSha])
    const cached = statsCache.get(key)
    if (cached !== undefined) return { ok: true, value: cached }

    const result = await runJson<unknown>([
      'codebase', 'mr', 'files', String(ref.number), '-R', repoPathOf(ref), '--version', String(comparison.number),
    ], signal)
    signal.throwIfAborted()
    if (!result.ok) return { ok: false, failure: toForgeFailure(result.failure) }
    if (!isRecord(result.value)) return { ok: false, failure: { code: 'unavailable', message: 'bytedcli mr files returned no object' } }
    const mismatch = verifyComparison(result.value, comparison, 'files')
    if (mismatch !== undefined) return { ok: false, failure: mismatch }
    const summary = result.value.summary
    const files = result.value.files
    // The CLI sums missing per-file counts as zero. Require the counts the API defines before trusting that sum.
    if (!isRecord(summary) || !isLineCount(summary.insertions) || !isLineCount(summary.deletions)
      || !Array.isArray(files) || summary.files !== files.length
      || files.some(file => !isRecord(file) || !isLineCount(file.LinesInserted) || !isLineCount(file.LinesDeleted))) {
      return { ok: false, failure: { code: 'unavailable', message: 'bytedcli mr files returned no usable line counts' } }
    }
    const stats: LineStats = { additions: summary.insertions, deletions: summary.deletions }
    if (statsCache.size >= 100) statsCache.clear()
    statsCache.set(key, stats)
    return { ok: true, value: stats }
  }

  async function snapshotFor(ref: ChangeRequestRef, signal: AbortSignal, completeChecks = false): Promise<ChangeRequestSnapshot | ForgeFailure> {
    const url = changeRequestUrl(ref)
    const [detailResult, statusResult, reviewerResult, repositoryResult, complete] = await Promise.all([
      runJson<unknown>(['codebase', 'mr', 'get', url], signal),
      runJson<unknown>(['codebase', 'mr', 'status', url, '--all-checks'], signal),
      runJson<unknown>(['codebase', 'mr', 'reviewer', 'list', url], signal),
      runJson<unknown>(['codebase', 'repo', 'get', repoPathOf(ref)], signal),
      completeChecks ? readCompleteChecks(cli, ref, undefined, signal) : Promise.resolve(undefined),
    ])
    if (!detailResult.ok) return toForgeFailure(detailResult.failure)
    if (!isRecord(detailResult.value) || !isRecord(detailResult.value.merge_request)) {
      return { code: 'unavailable', message: 'bytedcli mr get returned no merge request' }
    }
    if (!statusResult.ok) return toForgeFailure(statusResult.failure)
    if (reviewerResult.ok === false && reviewerResult.failure.code === 'unauthenticated') return toForgeFailure(reviewerResult.failure)
    if (!repositoryResult.ok) return toForgeFailure(repositoryResult.failure)
    if (complete !== undefined && !complete.ok) return toForgeFailure(complete.failure)
    const comparison = comparisonOf(detailResult.value.version ?? latestVersion(detailResult.value.merge_request))
    if (comparison === undefined) return { code: 'unavailable', message: 'bytedcli mr get returned no complete merge request version' }
    const status = statusResult.value
    const statusHead = isRecord(status) && isRecord(status.merge_request) ? status.merge_request.source_commit_id : undefined
    if (!isRecord(status) || !isString(statusHead) || statusHead.trim() === '') {
      return { code: 'unavailable', message: 'bytedcli mr status returned no head commit' }
    }
    if (statusHead !== comparison.headSha) {
      return { code: 'stale', message: 'The merge request detail and status named different head commits' }
    }
    if (!isRecord(status.check_runs) || !Array.isArray(status.check_runs.items)) {
      return { code: 'unavailable', message: 'bytedcli mr status returned no check run data' }
    }
    let fullStatus = status
    if (complete !== undefined && complete.ok) {
      if (complete.value.headSha.toLowerCase() !== comparison.headSha.toLowerCase()) return { code: 'stale', message: 'Check runs belong to another merge request head' }
      const checkRuns = complete.value.items
      const failed = checkRuns.some(item => ['failed', 'failure', 'cancelled', 'canceled', 'error', 'timed_out'].includes(String(item.Conclusion).toLowerCase()))
      const pending = checkRuns.some(item => !['completed', 'complete', 'finished'].includes(String(item.Status).toLowerCase()))
      const summary = checkRuns.length === 0 ? 'no_checks' : failed ? 'some_failed' : pending ? 'running' : complete.value.unknownCount > 0 ? 'unknown' : 'all_passed'
      fullStatus = { ...status, check_runs: { ...status.check_runs, items: checkRuns, summary, unknown_count: complete.value.unknownCount, truncated: false } }
    }
    const stats = await lineStatsFor(ref, comparison, signal)
    if (!stats.ok) return stats.failure
    const snapshot = snapshotFrom({
      ref,
      detail: detailResult.value,
      status: fullStatus,
      reviewers: reviewerResult.ok ? reviewerResult.value : undefined,
      reviewersTruncated: !reviewerResult.ok,
      repository: repositoryResult.value,
      ...stats.value,
    })
    if (snapshot === undefined) return { code: 'unavailable', message: 'bytedcli returned merge request data with missing required fields' }

    // In rc.4 the check-detail title derives "all passed" from the visible items, not the rollup. Without a
    // conclusive result, refuse lists that it would label green (or empty). Do not invent truncation or running checks.
    if (!snapshot.checksTruncated && snapshot.checksRollup !== 'success'
      && (status.check_runs.summary !== 'no_checks' || snapshot.checks.length !== 0)
      && !snapshot.checks.some(check => check.state === 'failure' || check.state === 'pending' || check.state === 'cancelled')) {
      return { code: 'unavailable', message: 'Codebase could not confirm the check results for this merge request head' }
    }
    return snapshot
  }

  async function listQuery(query: ForgeViewerQuery, signal: AbortSignal, pageToken?: string, pageSize?: number): Promise<{ ok: true; value: JsonRecord } | { ok: false; failure: ForgeFailure }> {
    const limit = Math.max(1, Math.min(pageSize ?? query.limit, options.maxViewerItems, 100))
    const args: string[] = [
      'codebase', 'search', 'mr', query.filter === 'authored' ? '--author' : '--reviewer', '@me', '--status', query.state,
      '--page-size', String(limit), '--verbose',
    ]
    if (query.order === 'updated') args.push('--sort-by', 'UpdatedAt', '--sort-order', 'Desc')
    else if (query.order === 'newest') args.push('--sort-by', 'CreatedAt', '--sort-order', 'Desc')
    else args.push('--sort-by', 'CreatedAt', '--sort-order', 'Asc')
    if (query.author !== null && query.filter !== 'authored') args.push('--author', query.author)
    if (query.repository !== null) args.push('--repo-path', `${query.repository.owner}/${query.repository.name}`)
    if (pageToken !== undefined) args.push('--page-token', pageToken)
    const result = await runJson<unknown>(args, signal)
    if (!result.ok) return { ok: false, failure: toForgeFailure(result.failure) }
    if (!isRecord(result.value)) return { ok: false, failure: { code: 'unavailable', message: 'bytedcli search mr returned no object' } }
    return { ok: true, value: result.value }
  }

  function summaryListOf(value: JsonRecord, viewer: string): ChangeRequestSummary[] {
    const result: ChangeRequestSummary[] = []
    for (const raw of asArray(value.merge_requests)) {
      const summary = summaryFromSearchItem(raw, viewer)
      if (summary !== undefined) result.push(summary)
    }
    return result
  }

  function sortSummaries(items: ChangeRequestSummary[], order: ForgeViewerQuery['order']): ChangeRequestSummary[] {
    const comparison = (left: ChangeRequestSummary, right: ChangeRequestSummary): number => {
      if (order === 'oldest') return Date.parse(left.createdAt) - Date.parse(right.createdAt)
      if (order === 'newest') return Date.parse(right.createdAt) - Date.parse(left.createdAt)
      return Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
    }
    return [...items].sort(comparison)
  }

  /** Whether a summary belongs in the viewer list of one state. The user's open view leaves draft change requests out. */
  function isListedSummary(summary: ChangeRequestSummary, state: ForgeViewerQuery['state'], filter: ForgeViewerFilter): boolean {
    return summary.state === state && !(filter === 'review-requested' && state === 'open' && summary.draft)
  }

  /**
   * Read every page of a viewer list, drop drafts from the open list, then sort. Returns the whole filtered list so
   * the caller can both slice its page and report a total that matches what the user actually sees.
   */
  async function listViewerSummaries(query: ForgeViewerQuery, viewer: string, signal: AbortSignal): Promise<{ ok: true; items: ChangeRequestSummary[]; total: number } | { ok: false; failure: ForgeFailure }> {
    const items: ChangeRequestSummary[] = []
    let token: string | undefined
    const tokens = new Set<string>()
    for (;;) {
      const result = await listQuery(query, signal, token, 100)
      if (!result.ok) return result
      for (const summary of summaryListOf(result.value, viewer)) {
        if (isListedSummary(summary, query.state, query.filter)) items.push(summary)
      }
      token = isString(result.value.next_page_token) && result.value.next_page_token !== '' ? result.value.next_page_token : undefined
      if (token === undefined) break
      if (tokens.has(token)) return { ok: false, failure: { code: 'unavailable', message: 'Codebase viewer pagination did not advance' } }
      tokens.add(token)
    }
    const sorted = sortSummaries(items, query.order)
    return { ok: true, items: sorted, total: sorted.length }
  }

  /** Count every change request a viewer query lists, following its cursor until the end or an inconsistent page. */
  async function countQuery(query: ForgeViewerQuery, signal: AbortSignal): Promise<{ ok: true; value: number } | { ok: false; failure: ForgeFailure }> {
    let count = 0
    let token: string | undefined
    const tokens = new Set<string>()
    for (;;) {
      const args = [
        'codebase', 'search', 'mr', query.filter === 'authored' ? '--author' : '--reviewer', '@me', '--status', query.state,
        '--page-size', '100',
      ]
      if (query.author !== null && query.filter !== 'authored') args.push('--author', query.author)
      if (query.repository !== null) args.push('--repo-path', `${query.repository.owner}/${query.repository.name}`)
      if (token !== undefined) args.push('--page-token', token)
      const result = await runJson<unknown>(args, signal)
      if (!result.ok) return { ok: false, failure: toForgeFailure(result.failure) }
      if (!isRecord(result.value)) return { ok: false, failure: { code: 'unavailable', message: 'bytedcli search mr returned no object' } }
      for (const raw of asArray(result.value.merge_requests)) {
        if (!isRecord(raw)) continue
        if (isString(raw.Status) && raw.Status.toLowerCase() !== query.state) continue
        if (query.filter === 'review-requested' && query.state === 'open' && raw.Draft === true) continue
        count += 1
      }
      token = isString(result.value.next_page_token) && result.value.next_page_token !== '' ? result.value.next_page_token : undefined
      if (token === undefined) break
      if (tokens.has(token)) return { ok: false, failure: { code: 'unavailable', message: 'Codebase viewer pagination did not advance' } }
      tokens.add(token)
    }
    return { ok: true, value: count }
  }

  async function mapRefs<T>(
    refs: readonly ChangeRequestRef[], signal: AbortSignal,
    read: (ref: ChangeRequestRef) => Promise<T | ForgeFailure>,
  ): Promise<ReadonlyMap<ChangeRequestKey, T | ForgeFailure>> {
    const results = new Map<ChangeRequestKey, T | ForgeFailure>()
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < refs.length) {
        const index = next
        next += 1
        const ref = refs[index]!
        results.set(changeRequestKey(ref), await read(ref))
      }
    }
    await Promise.all(Array.from({ length: Math.min(maxFetchConcurrency, Math.max(refs.length, 1)) }, worker))
    signal.throwIfAborted()
    return results
  }

  const reviewIO: ReviewIO = {
    version: versionInfo,
    comments: async (ref, _headSha, signal) => await runJson<JsonRecord>(['codebase', 'mr', 'comment', 'list', changeRequestUrl(ref)], signal),
    json: runJson,
  }

  async function briefFor(ref: ChangeRequestRef, signal: AbortSignal): Promise<ChangeRequestBrief | ForgeFailure> {
    const [detail, status] = await Promise.all([
      runJson<unknown>(['codebase', 'mr', 'get', changeRequestUrl(ref)], signal),
      runJson<unknown>(['codebase', 'mr', 'status', changeRequestUrl(ref), '--compact', '--all-checks'], signal),
    ])
    if (!detail.ok) return toForgeFailure(detail.failure)
    if (!status.ok) return toForgeFailure(status.failure)
    if (!isRecord(detail.value) || !isRecord(detail.value.merge_request) || !isRecord(status.value)
      || !isRecord(status.value.merge_request) || !isRecord(status.value.check_runs) || !Array.isArray(status.value.check_runs.items)) {
      return { code: 'unavailable', message: 'Codebase returned no complete brief response' }
    }
    const comparison = comparisonOf(detail.value.version ?? latestVersion(detail.value.merge_request))
    if (comparison === undefined) return { code: 'unavailable', message: 'Codebase returned no complete merge request version' }
    const statusHead = isString(status.value.merge_request.source_commit_id) ? status.value.merge_request.source_commit_id : undefined
    if (statusHead === undefined) return { code: 'unavailable', message: 'Codebase brief status named no head commit' }
    if (statusHead.toLowerCase() !== comparison.headSha.toLowerCase()) return { code: 'stale', message: 'The merge request moved while its brief was read' }
    const snapshot = snapshotFrom({
      ref, detail: detail.value, status: status.value, additions: 0, deletions: 0,
    })
    return snapshot === undefined ? { code: 'unavailable', message: 'Codebase returned incomplete brief fields' } : briefOf(snapshot)
  }

  const provider: ForgeProvider = {
    forge: FORGE,
    hosts: [HOST],
    label: 'Codebase',
    changeRequestNoun: 'merge-request',

    viewer: {
      hosts: [HOST],
      filters: new Set<ForgeViewerFilter>(['review-requested', 'authored']),
      maxItems: Math.min(options.maxViewerItems, 100),
    },
    // One snapshot read takes several seconds per merge request. Keep each forge fetch batch small enough that its
    // 30s deadline covers a typical bound-session workload; subsequent parts get their own read.
    snapshotBatchSize: 4,
    briefBatchSize: 4,

    repositoryFromRemote,
    changeRequestFromUrl,
    changeRequestUrl,

    async listForViewer(query: ForgeViewerQuery, signal: AbortSignal): Promise<ForgeViewerList | ForgeFailure> {
      if (query.host.toLowerCase() !== HOST) return { code: 'unsupported', message: `This provider does not list change requests on ${query.host}` }
      if (query.filter !== 'review-requested' && query.filter !== 'authored') return { code: 'unsupported', message: `This provider does not read the ${query.filter} list` }
      if (query.state !== 'open' && query.state !== 'merged' && query.state !== 'closed') {
        return { code: 'unsupported', message: `Unknown change request state ${String(query.state)}` }
      }
      const viewer = await viewerLogin(signal)
      if (!viewer.ok) return toForgeFailure(viewer.failure)
      if (query.filter === 'authored' && query.author !== null && query.author.toLowerCase() !== viewer.value.toLowerCase()) {
        return { viewer: viewer.value, items: [], total: 0 }
      }
      const listed = await listViewerSummaries(query, viewer.value, signal)
      if (!listed.ok) return listed.failure
      const limit = Math.max(1, Math.min(query.limit, options.maxViewerItems, 100))
      return { viewer: viewer.value, items: listed.items.slice(0, limit), total: listed.total }
    },

    async countForViewer(host: string, signal: AbortSignal): Promise<ReadonlyMap<ForgeViewerFilter, number> | ForgeFailure> {
      if (host.toLowerCase() !== HOST) return { code: 'unsupported', message: `This provider does not count change requests on ${host}` }
      const counts = await Promise.all(['review-requested', 'authored'].map(filter => countQuery({
        host, filter: filter as ForgeViewerFilter, repository: null, limit: 100, state: 'open', order: 'updated', author: null,
      }, signal)))
      const failure = counts.find(count => !count.ok)
      if (failure !== undefined) return (failure as { ok: false; failure: ForgeFailure }).failure
      return new Map<ForgeViewerFilter, number>([
        ['review-requested', (counts[0] as { ok: true; value: number }).value],
        ['authored', (counts[1] as { ok: true; value: number }).value],
      ])
    },

    async fetch(refs: readonly ChangeRequestRef[], signal: AbortSignal): Promise<ReadonlyMap<ChangeRequestKey, ChangeRequestSnapshot | ForgeFailure>> {
      return await mapRefs(refs, signal, async ref => await snapshotFor(ref, signal))
    },

    async fetchBriefs(refs: readonly ChangeRequestRef[], signal: AbortSignal): Promise<ReadonlyMap<ChangeRequestKey, ChangeRequestBrief | ForgeFailure>> {
      return await mapRefs(refs, signal, async ref => await briefFor(ref, signal))
    },

    async fetchChecks(ref: ChangeRequestRef, signal: AbortSignal): Promise<ChangeRequestSnapshot | ForgeFailure> {
      return snapshotFor(ref, signal, true)
    },

    async findByHead(repository, branch, signal): Promise<readonly ChangeRequestRef[]> {
      if (repository.host.toLowerCase() !== HOST) return []
      const repo = `${repository.owner}/${repository.name}`
      const [repoResult, result] = await Promise.all([
        runJson<unknown>(['codebase', 'repo', 'get', repo], signal),
        runJson<unknown>([
          'codebase', 'search', 'mr', '--repo-path', repo, '--source-branch', branch, '--status', 'open',
          '--page-size', '100', '--sort-by', 'CreatedAt', '--sort-order', 'Desc', '--verbose',
        ], signal),
      ])
      if (!repoResult.ok) throw new Error(repoResult.failure.message)
      if (!result.ok) throw new Error(result.failure.message)
      const repoInfo = isRecord(repoResult.value) && isRecord(repoResult.value.Repository)
        ? repoResult.value.Repository : isRecord(repoResult.value) && isRecord(repoResult.value.repository) ? repoResult.value.repository : undefined
      if (repoInfo === undefined || !isRecord(result.value)) throw new Error('bytedcli could not resolve this repository or head search')
      if (repoInfo.DefaultBranch === branch) return []
      const refs: ChangeRequestRef[] = []
      const seen = new Set<string>()
      for (const item of asArray(result.value.merge_requests)) {
        if (!isRecord(item)) continue
        if (isString(item.SourceBranchName) && item.SourceBranchName !== branch) continue
        const sameRepository = isString(item.SourceRepoId) && isString(item.TargetRepoId)
          ? item.SourceRepoId === item.TargetRepoId
          : isRecord(item.SourceRepository) && item.SourceRepository.Path === repo
        if (!sameRepository) continue
        const url = isString(item.URL) ? item.URL : undefined
        const ref = url === undefined ? undefined : changeRequestFromUrl(url)
        if (ref === undefined) continue
        const key = changeRequestKey(ref)
        if (seen.has(key)) continue
        seen.add(key)
        if (refs.length < 20) refs.push(ref)
      }
      return refs
    },

    async readiness(host: string, signal: AbortSignal): Promise<import('@deepseek-ai/dsh-experimental-forge/types').ForgeReadiness> {
      if (host.toLowerCase() !== HOST) {
        return { state: 'unavailable', message: `This provider serves only ${HOST}`, signIn: null }
      }
      const viewer = await viewerLogin(signal)
      if (viewer.ok) return { state: 'ready', message: null, signIn: null }
      if (viewer.failure.code === 'missing') return { state: 'tool-missing', message: viewer.failure.message, signIn: null }
      if (viewer.failure.code === 'unauthenticated') {
        return { state: 'unauthenticated', message: viewer.failure.message, signIn: { command: 'bytedcli auth login' } }
      }
      return { state: 'unavailable', message: viewer.failure.message, signIn: null }
    },

    async readDescription(ref: ChangeRequestRef, signal: AbortSignal): Promise<import('@deepseek-ai/dsh-experimental-forge/types').ChangeRequestDescription | ForgeFailure> {
      const result = await runJson<unknown>(['codebase', 'mr', 'get', changeRequestUrl(ref)], signal)
      if (!result.ok) return toForgeFailure(result.failure)
      const description = descriptionFromDetail(result.value)
      return description ?? { code: 'unavailable', message: 'bytedcli mr get returned no description fields' }
    },

    async readActivity(ref: ChangeRequestRef, signal: AbortSignal): Promise<import('@deepseek-ai/dsh-experimental-forge/types').ChangeRequestActivity | ForgeFailure> {
      const result = await runJson<unknown>(['codebase', 'mr', 'activity', changeRequestUrl(ref)], signal)
      if (!result.ok) return toForgeFailure(result.failure)
      const activity = activityFrom(result.value)
      return activity ?? { code: 'unavailable', message: 'bytedcli mr activity returned no events' }
    },

    async addComment(ref: ChangeRequestRef, body: string, signal: AbortSignal): Promise<ActionFailure | undefined> {
      const result = await runJson<unknown>(['codebase', 'mr', 'comment', 'create', changeRequestUrl(ref), '--body', body], signal)
      if (!result.ok) return toActionFailure(result.failure)
      return undefined
    },

    async readReview(ref: ChangeRequestRef, headSha: string, signal: AbortSignal): Promise<ForgeReviewData | ForgeFailure> {
      const viewer = await viewerLogin(signal)
      if (!viewer.ok) return toForgeFailure(viewer.failure)
      const result = await runJson<unknown>(['codebase', 'mr', 'comment', 'list', changeRequestUrl(ref)], signal)
      if (!result.ok) return toForgeFailure(result.failure)
      if (!isRecord(result.value) || !isRecord(result.value.merge_request)) {
        return { code: 'unavailable', message: 'bytedcli comment list returned no merge request' }
      }
      const commentHead = isString(latestVersion(result.value.merge_request)?.SourceCommitId)
        ? String(latestVersion(result.value.merge_request)!.SourceCommitId)
        : undefined
      if (commentHead === undefined) return { code: 'unavailable', message: 'Cannot prove the head of Codebase review threads' }
      if (commentHead.toLowerCase() !== headSha.toLowerCase()) {
        return { code: 'stale', message: 'The merge request head moved past the commit this review read named' }
      }
      const review = reviewDataFrom({ ref, headSha, comments: result.value, viewer: viewer.value })
      return review ?? { code: 'unavailable', message: 'bytedcli comment list returned no review data' }
    },

    async viewedFiles(ref: ChangeRequestRef, headSha: string, signal: AbortSignal): Promise<ForgeViewedFiles | ForgeFailure> {
      const info = await versionInfo(ref, signal)
      if (!info.ok) return toForgeFailure(info.failure)
      if (info.value.headSha.toLowerCase() !== headSha.toLowerCase()) return { code: 'stale', message: 'The merge request head moved past the commit this read named' }
      const args = ['codebase', 'mr', 'file-review', 'list', '--mr', changeRequestUrl(ref), '-R', repoPathOf(ref)]
      if (typeof info.value.version?.Number === 'number') args.push('--version', String(info.value.version.Number))
      const result = await runJson<unknown>(args, signal)
      if (!result.ok) return toForgeFailure(result.failure)
      return viewedFilesFrom(result.value, headSha) ?? { code: 'unavailable', message: 'bytedcli file-review list returned no files' }
    },

    async setViewed(ref: ChangeRequestRef, request, signal: AbortSignal): Promise<ActionFailure | undefined> {
      const info = await versionInfo(ref, signal)
      if (!info.ok) return toActionFailure(info.failure)
      if (info.value.headSha.toLowerCase() !== request.headSha.toLowerCase()) return { code: 'stale', message: 'The merge request head moved past the commit this viewed mark was for' }
      const args = [
        'codebase', 'mr', 'file-review', 'update', '--mr', changeRequestUrl(ref), '-R', repoPathOf(ref),
        '--file', request.path, '--state', request.viewed ? 'viewed' : 'unviewed', '--yes',
      ]
      if (typeof info.value.version?.Number === 'number') args.push('--version', String(info.value.version.Number))
      const result = await runJson<unknown>(args, signal)
      if (!result.ok) return toActionFailure(result.failure)
      return undefined
    },

    async writeReview(ref, write, signal) {
      signal.throwIfAborted()
      return await writeCodebaseReview(reviewIO, ref, write, signal)
    },

    async submitReview(ref, request, signal) {
      signal.throwIfAborted()
      return await submitCodebaseReview(reviewIO, ref, request, signal)
    },

    async changeState(ref: ChangeRequestRef, change, signal: AbortSignal): Promise<ActionFailure | undefined> {
      const repo = repoPathOf(ref)
      let args: string[]
      if (change === 'ready') args = ['codebase', 'mr', 'update', String(ref.number), '-R', repo, '--ready']
      else if (change === 'draft') args = ['codebase', 'mr', 'update', String(ref.number), '-R', repo, '--draft']
      else if (change === 'close') args = ['codebase', 'mr', 'close', String(ref.number), '-R', repo]
      else args = ['codebase', 'mr', 'reopen', String(ref.number), '-R', repo]
      const result = await runJson<unknown>(args, signal)
      return result.ok ? undefined : toActionFailure(result.failure)
    },

    async markReady(ref: ChangeRequestRef, signal: AbortSignal): Promise<ActionFailure | undefined> {
      return provider.changeState!(ref, 'ready', signal)
    },

    async merge(_ref, _request, signal): Promise<ActionFailure> {
      signal.throwIfAborted()
      return { code: 'failed', message: 'Merge in Codebase. bytedcli cannot make the merge conditional on the confirmed head commit.' }
    },

    async diff(ref: ChangeRequestRef, headSha: string, signal: AbortSignal, base?: string): Promise<string | ForgeFailure> {
      const result = await runJson<unknown>(['codebase', 'mr', 'diff', String(ref.number), '-R', repoPathOf(ref)], signal)
      signal.throwIfAborted()
      if (!result.ok) return toForgeFailure(result.failure)
      if (!isRecord(result.value)) return { code: 'unavailable', message: 'bytedcli mr diff returned no object' }
      const mismatch = verifyComparison(result.value, { headSha, baseSha: base }, 'diff')
      if (mismatch !== undefined) return mismatch
      const built = buildPatch(result.value)
      return built.kind === 'patch' ? built.patch : {
        code: built.reason === 'too-large' ? 'too-large' : 'unavailable', message: built.message,
      }
    },

    async fileText(ref: ChangeRequestRef, commit: string, path: string, signal: AbortSignal): Promise<string | ForgeFailure> {
      const result = await runJson<unknown>([
        'codebase', 'repo', 'file', path, '-R', repoPathOf(ref), '--revision', commit,
      ], signal)
      if (!result.ok) return toForgeFailure(result.failure)
      if (!isRecord(result.value) || !isRecord(result.value.file)) {
        return { code: 'unavailable', message: 'bytedcli repo file returned no file' }
      }
      const file = result.value.file
      if (file.IsBinary === true) return { code: 'unavailable', message: `${path} is a binary file` }
      if (file.IsLfs === true) return { code: 'unavailable', message: `${path} is an LFS pointer, not a directly readable text file` }
      if (file.TooLarge === true || file.Truncated === true) return { code: 'too-large', message: `bytedcli truncated ${path}` }
      if (!isString(file.Content)) return { code: 'unavailable', message: `bytedcli repo file returned no text for ${path}` }
      if (file.Encoding === 'base64') return Buffer.from(file.Content, 'base64').toString('utf8')
      return file.Content
    },

    fileUrl(ref: ChangeRequestRef, commit: string, path: string): string {
      return `${BASE_URL}/${encodeRepo(ref)}/blob/${encodeURIComponent(commit)}/${encodePath(path)}`
    },
    commits: async (ref, signal) => {
      const info = await versionInfo(ref, signal)
      if (!info.ok) return toForgeFailure(info.failure)
      return await readCommits(cli, ref, info.value, signal)
    },
    compare: (ref, base, head, signal) => {
      const repo = repoPathOf(ref)
      return (async () => {
        const repository = await runJson<unknown>(['codebase', 'repo', 'get', repo], signal)
        if (!repository.ok) return toForgeFailure(repository.failure)
        const id = isRecord(repository.value) && isRecord(repository.value.Repository)
          ? repository.value.Repository.Id : isRecord(repository.value) && isRecord(repository.value.repository) ? repository.value.repository.Id : undefined
        return !isString(id) ? { code: 'unavailable', message: 'Codebase named no repository ID for comparison' }
          : await compareCommits(cli, id, base, head, signal)
      })()
    },
    requestReviews: (ref, request, signal) => requestCodebaseReviews(cli, ref, request, signal),
    reviewerCandidates: (ref, query, signal) => codebaseReviewerCandidates(cli, ref, query, signal),
    updateBranch: (ref, request, signal) => updateCodebaseBranch(cli, ref, request, signal),
    setAutoMerge: (ref, request, signal) => setCodebaseAutoMerge(cli, ref, request, signal),
    rerunChecks: (ref, request, signal) => rerunCodebaseChecks(cli, ref, request, signal),
  }

  return provider
}
