/**
 * Pure translations between bytedcli's Codebase JSON and the provider-neutral Forge vocabulary.
 * Nothing here spawns a process or keeps state, so every branch is directly testable with recorded fixtures.
 */

import type {
  ChangeRequestActivity,
  ChangeRequestActivityItem,
  ChangeRequestAutoMerge,
  ChangeRequestCheck,
  ChangeRequestDescription,
  ChangeRequestLabel,
  ChangeRequestRef,
  ChangeRequestReviewer,
  ChangeRequestSnapshot,
  ChangeRequestState,
  ChangeRequestSummary,
  ChangeRequestViewerReview,
  CheckState,
  ChecksRollup,
  ForgeAnchor,
  ForgeCheckId,
  ForgeCommentAuthor,
  ForgeCommentId,
  ForgeLineComment,
  ForgePendingReview,
  ForgeReviewComment,
  ForgeReviewData,
  ForgeReviewEvent,
  ForgeReviewId,
  ForgeReviewThread,
  ForgeThreadId,
  ForgeViewedFiles,
  ForgeViewedState,
  MergeMethod,
  ReviewDecision,
  ReviewVerdict,
} from '@deepseek-ai/dsh-experimental-forge/types'

export const FORGE = 'codebase'
export const HOST = 'code.byted.org'
export const BASE_URL = `https://${HOST}`

export type JsonRecord = Record<string, unknown>

export function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function bool(value: unknown): boolean {
  return value === true
}

/** Split `owner/repo` with a possibly nested owner path. */
export function parseRepoPath(raw: string): { owner: string; name: string } | undefined {
  const clean = raw.replace(/^\/+|\/+$/g, '')
  if (clean === '') return undefined
  const parts = clean.split('/')
  if (parts.length < 2 || parts.some(part => part === '' || part === '.' || part === '..')) return undefined
  return { owner: parts.slice(0, -1).join('/'), name: parts[parts.length - 1]! }
}

/** Parse a merge request web URL on code.byted.org. */
export function changeRequestFromUrl(raw: string): ChangeRequestRef | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== HOST) return undefined
  const pathname = url.pathname.replace(/\/+$/, '')
  const match = /^(.+)\/merge_requests\/(\d+)$/.exec(pathname)
  if (match === null) return undefined
  const repoPath = match[1]!.replace(/\/-$/, '')
  const repo = parseRepoPath(repoPath)
  const number = Number(match[2])
  if (repo === undefined || !Number.isSafeInteger(number) || number <= 0) return undefined
  return { repository: { forge: FORGE, host: HOST, owner: repo.owner, name: repo.name }, number }
}

/** Parse a Git remote URL (https, ssh or SCP-like) pointing at code.byted.org. */
export function repositoryFromRemote(raw: string): ChangeRequestRef['repository'] | undefined {
  const value = raw.trim()
  let repoPath: string | undefined
  if (value.includes('://')) {
    try {
      const url = new URL(value)
      if (url.hostname.toLowerCase() !== HOST) return undefined
      repoPath = decodeURIComponent(url.pathname)
    } catch {
      return undefined
    }
  } else {
    const match = /^(?:[^@\s]+@)?([^:/\s]+):(.+)$/.exec(value)
    if (match === null || match[1]!.toLowerCase() !== HOST) return undefined
    repoPath = match[2]
  }
  if (repoPath === undefined) return undefined
  const clean = repoPath.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  const repo = parseRepoPath(clean)
  if (repo === undefined) return undefined
  return { forge: FORGE, host: HOST, owner: repo.owner, name: repo.name }
}

export function changeRequestUrl(ref: ChangeRequestRef): string {
  const { owner, name } = ref.repository
  return `${BASE_URL}/${owner}/${name}/merge_requests/${ref.number}`
}

export function repoPathOf(ref: ChangeRequestRef): string {
  return `${ref.repository.owner}/${ref.repository.name}`
}

function normalizeState(value: unknown): ChangeRequestState | undefined {
  const state = text(value)?.toLowerCase()
  if (state === 'open' || state === 'merged' || state === 'closed') return state
  return undefined
}

function checksRollupOf(value: unknown): ChecksRollup {
  const state = text(value)?.toLowerCase()
  if (state === 'passed' || state === 'success' || state === 'all_passed') return 'success'
  if (state === 'failed' || state === 'failure' || state === 'some_failed') return 'failure'
  if (state === 'pending' || state === 'running') return 'pending'
  return 'none'
}

function reviewDecisionOf(value: unknown): ReviewDecision {
  // `mr search --verbose` spells ReviewStatus.Status, while `mr status` uses review.status.
  const status = isRecord(value) ? (text(value.Status) ?? text(value.status))?.toLowerCase() : text(value)?.toLowerCase()
  if (status === 'passed' || status === 'approved') return 'approved'
  if (status === 'disapproved' || status === 'changes_requested' || status === 'changes-requested') return 'changes-requested'
  if (status === 'pending') return 'review-required'
  return 'none'
}

function reviewVerdictOf(value: unknown): ReviewVerdict | null {
  const status = text(value)?.toLowerCase()
  if (status === 'approved' || status === 'passed') return 'approved'
  if (status === 'disapproved' || status === 'changes_requested' || status === 'changes-requested') return 'changes-requested'
  if (status === 'commented' || status === 'comment') return 'commented'
  if (status === 'dismissed' || status === 'withdrawn') return 'dismissed'
  return null
}

/** The latest merge request version by its ascending Number. */
export function latestVersion(mr: unknown): JsonRecord | undefined {
  if (!isRecord(mr)) return undefined
  let best: JsonRecord | undefined
  let bestNumber = -Infinity
  for (const candidate of array(mr.Versions)) {
    if (!isRecord(candidate)) continue
    const number = numberValue(candidate.Number) ?? 0
    if (number >= bestNumber) {
      bestNumber = number
      best = candidate
    }
  }
  return best
}

function headShaOf(mr: unknown): string | undefined {
  if (isRecord(mr) && isRecord(mr.SourceBranch) && isRecord(mr.SourceBranch.Commit)) {
    const branchHead = text(mr.SourceBranch.Commit.Id)
    if (branchHead !== undefined) return branchHead
  }
  return text(latestVersion(mr)?.SourceCommitId)
}

function authorOf(value: unknown): ForgeCommentAuthor | null {
  if (!isRecord(value)) return null
  const login = text(value.Username)
  if (login === undefined) return null
  const type = text(value.Type)?.toLowerCase()
  return {
    login,
    avatarUrl: text(value.AvatarURL) ?? null,
    bot: type === 'bot' || type === 'app' || type === 'application',
  }
}

/** The signed-in user's latest submitted review recorded in a verbose search item's ReviewStatus. */
function viewerReviewOf(value: unknown, viewer: string | null): ChangeRequestViewerReview | null {
  if (viewer === null || !isRecord(value)) return null
  let latest: JsonRecord | undefined
  let latestAt = -Infinity
  for (const raw of array(value.EffectiveReviews)) {
    if (!isRecord(raw)) continue
    const author = isRecord(raw.CreatedBy) ? raw.CreatedBy : undefined
    if (text(author?.Username) !== viewer) continue
    const at = Date.parse(text(raw.CreatedAt) ?? '')
    const time = Number.isFinite(at) ? at : 0
    if (latest === undefined || time >= latestAt) {
      latest = raw
      latestAt = time
    }
  }
  if (latest === undefined) return null
  const verdict = reviewVerdictOf(latest.Status)
  if (verdict === null) return null
  return { verdict, reviewedSha: text(latest.CommitId) ?? null }
}

/** Search-result row → ChangeRequestSummary. Returns undefined when required fields are missing. */
export function summaryFromSearchItem(item: unknown, viewer: string | null): ChangeRequestSummary | undefined {
  if (!isRecord(item)) return undefined
  const url = text(item.URL)
  const ref = url === undefined ? undefined : changeRequestFromUrl(url)
  const state = normalizeState(item.Status)
  const headSha = headShaOf(item)
  const createdAt = text(item.CreatedAt)
  const updatedAt = text(item.UpdatedAt)
  if (ref === undefined || state === undefined || headSha === undefined || createdAt === undefined || updatedAt === undefined) {
    return undefined
  }
  return {
    ref,
    state,
    url: changeRequestUrl(ref),
    title: text(item.Title) ?? '',
    draft: bool(item.Draft),
    author: authorOf(item.CreatedBy),
    headSha,
    checksRollup: checksRollupOf(item.CheckRunSummaryStatus),
    reviewDecision: reviewDecisionOf(item.ReviewStatus),
    viewerReview: viewerReviewOf(item.ReviewStatus, viewer),
    viewerRequest: { team: null },
    updatedAt,
    createdAt,
  }
}

function labelOf(value: unknown): ChangeRequestLabel | undefined {
  if (!isRecord(value)) return undefined
  const name = text(value.Name) ?? text(value.name)
  if (name === undefined) return undefined
  const rawColor = text(value.Color) ?? text(value.color)
  const color = rawColor?.replace(/^#/, '')
  return { name, color: color !== undefined && /^[0-9a-f]{6}$/i.test(color) ? color : null }
}

/** `mr get` detail → ChangeRequestDescription. */
export function descriptionFromDetail(detail: unknown): ChangeRequestDescription | undefined {
  if (!isRecord(detail) || !isRecord(detail.merge_request)) return undefined
  const mr = detail.merge_request
  const createdAt = text(mr.CreatedAt)
  if (createdAt === undefined) return undefined
  const labels: ChangeRequestLabel[] = []
  for (const raw of array(mr.Labels)) {
    const label = labelOf(raw)
    if (label !== undefined) labels.push(label)
  }
  return {
    body: text(mr.Description) ?? '',
    labels,
    labelsTruncated: false,
    images: {},
    imagesExpireAt: null,
    createdAt,
  }
}

function includesLogin(list: unknown, login: string): boolean {
  for (const item of array(list)) {
    if (typeof item === 'string') {
      if (item === login) return true
      continue
    }
    if (!isRecord(item)) continue
    const candidate = text(item.Username) ?? (isRecord(item.User) ? text(item.User.Username) : undefined)
    if (candidate === login) return true
  }
  return false
}

function reviewerFromRecord(record: JsonRecord, review: JsonRecord | undefined): ChangeRequestReviewer | undefined {
  const user = isRecord(record.User) ? record.User : record
  const login = text(record.Username) ?? text(user.Username)
  if (login === undefined) return undefined
  const type = text(record.Type)?.toLowerCase()
  const approved = includesLogin(review?.approved_by, login)
  const disapproved = includesLogin(review?.disapproved_by, login)
  const verdict: ReviewVerdict | null = approved ? 'approved' : disapproved ? 'changes-requested' : null
  return {
    kind: type === 'bot' || type === 'app' || type === 'application' ? 'bot' : 'user',
    login,
    avatarUrl: text(record.AvatarURL) ?? text(user.AvatarURL) ?? null,
    // The overview draws a pending badge for a requested reviewer and hides a known verdict. A reviewer with a
    // verdict is therefore no longer an open request in this snapshot.
    requested: verdict === null,
    codeOwner: bool(record.RequiredApprover),
    verdict,
    reviewedSha: null,
  }
}

/** Combine `mr reviewer list` and the review summary into snapshot reviewers. */
export function reviewersFrom(reviewerList: unknown, review: unknown, author?: string | null): ChangeRequestReviewer[] {
  const reviewRecord = isRecord(review) ? review : undefined
  const rawReviewers = isRecord(reviewerList)
    ? array(reviewerList.reviewers)
    : Array.isArray(reviewerList) ? reviewerList : []
  const seen = new Set<string>()
  const result: ChangeRequestReviewer[] = []
  for (const raw of rawReviewers) {
    if (!isRecord(raw)) continue
    const reviewer = reviewerFromRecord(raw, reviewRecord)
    if (reviewer === undefined || seen.has(reviewer.login) || reviewer.login === author) continue
    seen.add(reviewer.login)
    result.push(reviewer)
  }
  // Accounts that submitted an approval or a change request but are not currently listed as assigned reviewers.
  for (const [key, verdict] of [['approved_by', 'approved'], ['disapproved_by', 'changes-requested']] as const) {
    for (const raw of array(reviewRecord?.[key])) {
      if (!isRecord(raw)) continue
      const login = text(raw.Username) ?? (isRecord(raw.User) ? text(raw.User.Username) : undefined)
      if (login === undefined || seen.has(login) || login === author) continue
      seen.add(login)
      result.push({
        kind: text(raw.Type)?.toLowerCase() === 'bot' ? 'bot' : 'user',
        login,
        avatarUrl: text(raw.AvatarURL) ?? (isRecord(raw.User) ? text(raw.User.AvatarURL) ?? null : null),
        requested: false,
        codeOwner: false,
        verdict,
        reviewedSha: null,
      })
    }
  }
  return result
}

/** Codebase's non-success conclusions used by check rollups and rerun eligibility. */
export function checkRunIsFailure(item: JsonRecord): boolean {
  const conclusion = (text(item.conclusion) ?? text(item.Conclusion))?.toLowerCase()
  return ['failed', 'failure', 'cancelled', 'canceled', 'error', 'timed_out', 'warning'].includes(conclusion ?? '')
}

function checkStateOf(item: JsonRecord): CheckState {
  const status = text(item.status) ?? text(item.Status)
  const normalizedStatus = status?.toLowerCase()
  if (normalizedStatus !== undefined && normalizedStatus !== 'completed' && normalizedStatus !== 'complete' && normalizedStatus !== 'finished') return 'pending'
  const conclusion = (text(item.conclusion) ?? text(item.Conclusion))?.toLowerCase()
  switch (conclusion) {
    case 'succeeded':
    case 'success':
      return 'success'
    case 'failed':
    case 'failure':
    case 'warning':
      return 'failure'
    case 'cancelled':
    case 'canceled':
      return 'cancelled'
    case 'skipped':
      return 'skipped'
    case 'neutral':
      return 'neutral'
    default:
      return 'neutral'
  }
}

/** A rerun exposed by the check's owner, never inferred from its name or from Refresh/Cancel. */
function rerunOf(item: JsonRecord): ForgeCheckId | null {
  const id = text(item.id) ?? text(item.Id)
  if (id === undefined || !Array.isArray(item.Operations)) return null
  for (const raw of item.Operations) {
    if (!isRecord(raw)) continue
    const operation = text(raw.Id)
    const description = `${text(raw.Label) ?? ''} ${text(raw.Description) ?? ''}`
    if (operation !== undefined && /(?:re[-_ ]?run|retry|重跑)/i.test(description)) {
      return JSON.stringify([id, operation]) as ForgeCheckId
    }
  }
  return null
}

export function checksFrom(status: unknown): ChangeRequestCheck[] {
  if (!isRecord(status) || !isRecord(status.check_runs)) return []
  const result: ChangeRequestCheck[] = []
  for (const raw of array(status.check_runs.items)) {
    if (!isRecord(raw)) continue
    const name = text(raw.name) ?? text(raw.Name)
    if (name === undefined) continue
    const state = checkStateOf(raw)
    result.push({
      name,
      state,
      url: text(raw.details_url) ?? text(raw.DetailsURL) ?? null,
      workflow: null,
      startedAt: text(raw.StartedAt) ?? null,
      completedAt: state === 'pending' ? null : text(raw.updated_at) ?? text(raw.UpdatedAt) ?? text(raw.CompletedAt) ?? null,
      rerun: rerunOf(raw),
    })
  }
  return result
}

function rollupFromStatus(status: unknown, checks: readonly ChangeRequestCheck[]): ChecksRollup {
  if (!isRecord(status) || !isRecord(status.check_runs)) return 'none'
  const summary = checksRollupOf(status.check_runs.summary)
  if (summary === 'failure' || checks.some(check => check.state === 'failure')) return 'failure'
  if (summary === 'pending' || checks.some(check => check.state === 'pending')) return 'pending'
  // Forge has no unknown rollup. Do not infer green from a subset, neutral checks, or unknown conclusions.
  if (summary === 'success' && status.check_runs.truncated === false && (numberValue(status.check_runs.unknown_count) ?? 0) === 0) return 'success'
  return 'none'
}

/** State transitions we offer in the snapshot; the host still refuses ones the user may not make. */
export function stateChangesOf(state: ChangeRequestState, draft: boolean): readonly ('ready' | 'draft' | 'close' | 'reopen')[] {
  if (state === 'merged') return []
  if (state === 'closed') return ['reopen']
  return draft ? ['ready', 'close'] : ['draft', 'close']
}

function mergeMethodOf(raw: unknown): MergeMethod | undefined {
  if (raw === 'rebase_merge') return 'rebase'
  if (raw === 'merge_commit') return 'merge'
  return undefined
}

/** The repository's methods, with the MR's current squash choice first. This is not a claim that `merge` is safe. */
function mergeMethodsOf(mr: JsonRecord, repository: JsonRecord | undefined): MergeMethod[] {
  const configured = array(repository?.AllowedMergeMethods).map(mergeMethodOf).filter((value): value is MergeMethod => value !== undefined)
  const current = mergeMethodOf(mr.MergeMethod)
  const base = configured.length > 0 ? [...new Set(configured)] : current === undefined ? [] : [current]
  if (base.length === 0) return []
  const policy = text(repository?.SquashCommitsBeforeMergeLevel)?.toLowerCase()
  if (policy === 'required') return ['squash']
  if (policy === 'never' || policy === 'disabled' || policy === 'forbidden') return base
  return bool(mr.SquashCommits) ? ['squash', ...base] : [...base, 'squash']
}

function autoMergeOf(mr: JsonRecord, state: ChangeRequestState, methods: readonly MergeMethod[]): ChangeRequestAutoMerge {
  const enabled = state === 'open' && bool(mr.AutoMerge)
  const canUpdate = isRecord(mr.CurrentUser) && bool(mr.CurrentUser.CanUpdate)
  return {
    enabled,
    method: enabled ? methods[0] ?? null : null,
    enabledBy: enabled ? authorOf(mr.AutoMergeEnabledBy)?.login ?? null : null,
    // The AutoMerge update has no expected-head field. Disabling has no head argument in Forge.
    canEnable: false,
    canDisable: enabled && canUpdate,
  }
}

export function briefOf(snapshot: ChangeRequestSnapshot): Pick<ChangeRequestSnapshot,
  'ref' | 'url' | 'title' | 'state' | 'draft' | 'mergeability' | 'reviewDecision' | 'checksRollup'> {
  return {
    ref: snapshot.ref, url: snapshot.url, title: snapshot.title, state: snapshot.state, draft: snapshot.draft,
    mergeability: snapshot.mergeability, reviewDecision: snapshot.reviewDecision, checksRollup: snapshot.checksRollup,
  }
}

function mergeabilityOf(status: unknown): 'mergeable' | 'conflicting' | 'unknown' {
  if (!isRecord(status) || !isRecord(status.mergeability)) return 'unknown'
  if (status.mergeability.mergeable === true) return 'mergeable'
  const reason = `${text(status.mergeability.reason) ?? ''} ${text(status.mergeability.reason_detail) ?? ''}`.toLowerCase()
  if (reason.includes('conflict')) return 'conflicting'
  // Codebase's `mergeable` also folds review and check gates in. Forge's Mergeability only means "no conflicts":
  // checks_failed, review_not_passed and thread_unresolved are therefore mergeable for this field, while mergeReady
  // (which also uses the host boolean) stays false.
  if (reason.includes('pending') || reason.includes('calculating') || reason.includes('unknown') || reason === '') return 'unknown'
  return 'mergeable'
}

export interface SnapshotSources {
  readonly ref: ChangeRequestRef
  /** `data` of `mr get`. */
  readonly detail: unknown
  /** `data` of `mr status --compact --all-checks`. */
  readonly status?: unknown
  /** `data` of `mr reviewer list`. */
  readonly reviewers?: unknown
  /** Whether the reviewer read failed or returned only part of the list. */
  readonly reviewersTruncated?: boolean
  /** `data` of `repo get`; tests may pass a direct repository record. */
  readonly repository?: unknown
  readonly additions: number
  readonly deletions: number
}

/** `mr get` + `mr status` + `mr reviewer list` + verified line counts → ChangeRequestSnapshot. */
export function snapshotFrom(sources: SnapshotSources): ChangeRequestSnapshot | undefined {
  const { ref, detail } = sources
  if (!isRecord(detail) || !isRecord(detail.merge_request)) return undefined
  const mr = detail.merge_request
  const version = isRecord(detail.version) ? detail.version : latestVersion(mr)
  const state = normalizeState(mr.Status)
  const headSha = text(version?.SourceCommitId) ?? headShaOf(mr)
  const updatedAt = text(mr.UpdatedAt)
  // Stacked/multi-commit changes may not have a source branch. Keep their versioned source ref so the head remains readable.
  const headBranch = text(mr.SourceBranchName) ?? text(version?.SourceRef) ?? headSha
  const baseBranch = text(mr.TargetBranchName)
  if (state === undefined || headSha === undefined || updatedAt === undefined || headBranch === undefined || baseBranch === undefined) {
    return undefined
  }
  const draft = bool(mr.Draft)
  const status = sources.status
  const review = isRecord(status) && isRecord(status.review) ? status.review : undefined
  const mergeability = mergeabilityOf(status)
  const hostMergeable = isRecord(status) && isRecord(status.mergeability) && status.mergeability.mergeable === true
  const reviewers = reviewersFrom(sources.reviewers, review, authorOf(mr.CreatedBy)?.login ?? null)
  const checks = checksFrom(status)
  const threads = isRecord(status) && isRecord(status.threads) ? status.threads : undefined
  const rawRepository = isRecord(sources.repository) ? sources.repository : undefined
  const repository = isRecord(rawRepository?.Repository) ? rawRepository.Repository
    : isRecord(rawRepository?.repository) ? rawRepository.repository
      : rawRepository !== undefined ? rawRepository
        : isRecord(mr.TargetRepository) ? mr.TargetRepository : undefined
  const mergeMethods = mergeMethodsOf(mr, repository)
  const canUpdate = isRecord(mr.CurrentUser) && bool(mr.CurrentUser.CanUpdate)
  const canWrite = isRecord(repository?.CurrentUser) && bool(repository.CurrentUser.CanWrite)
  const behind = numberValue(mr.DivergedCommitsCount) ?? 0
  const sourceRepoId = text(mr.SourceRepoId)
  const sameRepository = sourceRepoId !== undefined && sourceRepoId === text(mr.TargetRepoId)
  return {
    ref,
    url: changeRequestUrl(ref),
    title: text(mr.Title) ?? '',
    state,
    draft,
    stateChanges: canUpdate ? stateChangesOf(state, draft) : [],
    author: authorOf(mr.CreatedBy)?.login ?? null,
    headBranch,
    baseBranch,
    headSha,
    ...(text(version?.BaseCommitId) !== undefined ? { baseSha: text(version?.BaseCommitId)! } : {}),
    additions: sources.additions,
    deletions: sources.deletions,
    mergeability,
    mergeReady: hostMergeable && state === 'open' && !draft,
    mergeMethods,
    autoMerge: autoMergeOf(mr, state, mergeMethods),
    branchUpdates: state === 'open' && behind > 0 && mergeability !== 'conflicting' && canWrite && sameRepository ? ['rebase'] : [],
    reviewDecision: reviewDecisionOf(review),
    reviewers,
    reviewersTruncated: sources.reviewersTruncated ?? sources.reviewers === undefined,
    canRequestReviews: state === 'open' && canUpdate,
    checks,
    checksRollup: rollupFromStatus(status, checks),
    checksTruncated: isRecord(status) && isRecord(status.check_runs) ? bool(status.check_runs.truncated) : false,
    canRerunChecks: state === 'open' && checks.some(check => check.rerun !== null),
    unresolvedThreads: threads === undefined ? 0 : numberValue(threads.unresolved_count) ?? 0,
    threadsTruncated: threads === undefined,
    closingIssues: [],
    // Associated work-items are not GitLab's closes_issues list. Do not call the unknown list complete.
    closingIssuesTruncated: true,
    updatedAt,
    closedAt: text(mr.MergedAt) ?? text(mr.ClosedAt) ?? null,
  }
}

function positionAnchor(position: JsonRecord | undefined, commit: string): ForgeAnchor | undefined {
  if (position === undefined) return undefined
  const startLine = numberValue(position.StartLine)
  const endLine = numberValue(position.EndLine)
  if (startLine === undefined || endLine === undefined) return undefined
  return { commit, startLine, endLine }
}

function sideOf(position: JsonRecord | undefined): 'L' | 'R' | undefined {
  const side = text(position?.Side)?.toLowerCase()
  if (side === 'old' || side === 'left') return 'L'
  if (side === 'new' || side === 'right') return 'R'
  return undefined
}

function commentFrom(raw: unknown, pending: boolean): ForgeReviewComment | undefined {
  if (!isRecord(raw)) return undefined
  const id = text(raw.Id)
  const createdAt = text(raw.CreatedAt)
  if (id === undefined || createdAt === undefined) return undefined
  const currentUser = isRecord(raw.CurrentUser) ? raw.CurrentUser : undefined
  return {
    id: id as ForgeCommentId,
    author: authorOf(raw.CreatedBy),
    body: text(raw.Content) ?? '',
    createdAt,
    pending,
    url: null,
    viewerCanEdit: pending || bool(currentUser?.CanUpdate),
    viewerCanDelete: pending || bool(currentUser?.CanDelete),
  }
}

export interface ReviewSources {
  readonly ref: ChangeRequestRef
  readonly headSha: string
  /** `data` of `mr comment list <url>`. */
  readonly comments: unknown
  readonly viewer: string | null
}

/** `mr comment list` → ForgeReviewData (threads, anchors, pending drafts and permissions). */
export function reviewDataFrom(sources: ReviewSources): ForgeReviewData | undefined {
  if (!isRecord(sources.comments)) return undefined
  const data = sources.comments
  const threads: ForgeReviewThread[] = []
  let draftCount = 0
  let dropped = Array.isArray(data.threads) ? 0 : 1
  for (const rawThread of array(data.threads)) {
    if (!isRecord(rawThread)) { dropped += 1; continue }
    const id = text(rawThread.Id)
    if (id === undefined) { dropped += 1; continue }
    const positions = array(rawThread.Positions).filter(isRecord)
    const first = positions[0]
    const last = positions[positions.length - 1]
    const side = sideOf(last) ?? sideOf(first)
    const path = text(last?.Path) ?? text(first?.Path)
    if (path === undefined || side === undefined) { dropped += 1; continue }
    const outdated = bool(rawThread.Outdated)
    const currentAnchor = outdated ? undefined : positionAnchor(last, sources.headSha)
    const current = currentAnchor !== undefined && text(last?.NewCommitId)?.toLowerCase() === sources.headSha.toLowerCase() ? currentAnchor : undefined
    const originalCommit = text(first?.NewCommitId)
    const original = originalCommit === undefined ? undefined : positionAnchor(first, originalCommit)
    const comments: ForgeReviewComment[] = []
    for (const rawComment of array(rawThread.Comments)) {
      const comment = commentFrom(rawComment, false)
      if (comment === undefined) dropped += 1
      else comments.push(comment)
    }
    for (const rawDraft of array(rawThread.DraftComments)) {
      const comment = commentFrom(rawDraft, true)
      if (comment !== undefined) {
        comments.push(comment)
        draftCount += 1
      } else dropped += 1
    }
    const rawDiff = isRecord(rawThread.TruncatedDiff) ? rawThread.TruncatedDiff : undefined
    const threadCurrentUser = isRecord(rawThread.CurrentUser) ? rawThread.CurrentUser : undefined
    threads.push({
      id: id as ForgeThreadId,
      path,
      side,
      subject: positions.length === 0 ? 'file' : 'line',
      current: current ?? null,
      original: original ?? null,
      diffHunk: text(rawDiff?.RawPatch) ?? null,
      resolved: text(rawThread.Status)?.toLowerCase() === 'resolved',
      viewerCanReply: true,
      viewerCanResolve: threadCurrentUser === undefined ? true : bool(threadCurrentUser.CanUpdate) || bool(threadCurrentUser.CanResolve),
      comments,
    })
  }
  const total = numberValue(data.total_thread_count)
  const pendingReview: ForgePendingReview | null = draftCount > 0
    ? { id: `codebase-drafts:${sources.ref.number}` as ForgeReviewId, comments: draftCount }
    : null
  const mr = isRecord(data.merge_request) ? data.merge_request : undefined
  const currentUser = isRecord(mr?.CurrentUser) ? mr.CurrentUser : undefined
  const selfAuthored = isRecord(mr?.CreatedBy) && sources.viewer !== null
    && text(mr.CreatedBy.Username)?.toLowerCase() === sources.viewer.toLowerCase()
  const events = selfAuthored === true ? ['comment'] as const : [
    'comment',
    ...currentUser?.CanApprove === false ? [] : ['approve'],
    ...currentUser?.CanDisapprove === false ? [] : ['request-changes'],
  ] as ForgeReviewEvent[]
  return {
    headSha: sources.headSha,
    viewer: sources.viewer,
    threads,
    truncated: dropped > 0 || total !== undefined && total > threads.length,
    pendingReview,
    viewerCanReview: true,
    reviewEvents: events,
  }
}

/** `mr file-review list` → ForgeViewedFiles. */
export function viewedFilesFrom(data: unknown, headSha: string): ForgeViewedFiles | undefined {
  if (!isRecord(data)) return undefined
  const files: Record<string, ForgeViewedState> = {}
  for (const raw of array(data.files)) {
    if (!isRecord(raw)) continue
    const path = text(raw.path) ?? text(raw.Path)
    if (path === undefined) continue
    files[path] = bool(raw.viewed) ? 'viewed' : 'unviewed'
  }
  return { headSha, files, truncated: false }
}

function activityKindOf(event: JsonRecord): ChangeRequestActivityItem | undefined {
  const type = text(event.Type)?.toLowerCase()
  const at = text(event.CreatedAt)
  if (type === undefined || at === undefined) return undefined
  const actor = authorOf(event.Author)
  if (type === 'merge_request_reviewed') {
    const verdict = reviewVerdictOf(event.ReviewStatus) ?? 'commented'
    return { kind: 'review', at, actor, verdict, body: text(event.Content) ?? '', comments: 0, url: null }
  }
  if (type === 'merge_request_created') return { kind: 'other', at, actor, text: 'created the merge request' }
  if (type === 'merge_request_edited') return { kind: 'other', at, actor, text: 'edited the merge request' }
  if (type === 'merge_request_pushed') return { kind: 'other', at, actor, text: 'pushed commits' }
  if (type === 'merge_request_merged') return { kind: 'merged', at, actor }
  if (type === 'merge_request_closed') return { kind: 'closed', at, actor }
  if (type === 'merge_request_reopened') return { kind: 'reopened', at, actor }
  return { kind: 'other', at, actor, text: type.replace(/_/g, ' ') }
}

/** `mr activity` (newest first) → ChangeRequestActivity (oldest first). */
export function activityFrom(data: unknown): ChangeRequestActivity | undefined {
  if (!isRecord(data)) return undefined
  const events = array(data.events).filter(isRecord)
  const items: ChangeRequestActivityItem[] = []
  for (const event of events) {
    const item = activityKindOf(event)
    if (item !== undefined) items.push(item)
  }
  items.sort((left, right) => Date.parse(left.at) - Date.parse(right.at))
  const count = numberValue(data.event_count)
  return { items, truncated: count !== undefined && count > items.length, viewerCanComment: true }
}

/** Validate the bytedcli line comment anchor before it is turned into a position JSON. */
export function lineCommentPosition(comment: ForgeLineComment, headSha: string, baseSha: string): JsonRecord {
  return {
    Type: 'content',
    Side: comment.side === 'L' ? 'old' : 'new',
    OldCommitId: baseSha,
    NewCommitId: headSha,
    Path: comment.path,
    StartLine: comment.startLine,
    EndLine: comment.endLine,
  }
}
