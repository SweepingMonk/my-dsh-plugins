import type {
  AutoMergeRequest, BranchUpdateRequest, ChangeRequestRef, ForgeActionFailure, ForgeReviewerCandidate,
  ForgeReviewersRequest, ForgeFailure,
} from '@deepseek-ai/dsh-experimental-forge/types'
import type { Bytedcli, CliResult } from './bytedcli.ts'
import { actionFailure, forgeFailure, unavailable } from './failures.ts'
import { changeRequestUrl, isRecord, latestVersion, repoPathOf } from './mapping.ts'

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function failed<T>(message: string): CliResult<T> {
  return { ok: false, failure: unavailable(message) }
}

interface Version {
  readonly mrId: string
  readonly repositoryId: string
  readonly headSha: string
  readonly headBranch: string
  readonly baseBranch: string
  readonly sourceRepoId?: string
  readonly targetRepoId?: string
  readonly author?: string
  readonly autoMerge: boolean
  readonly canUpdate: boolean
  readonly open: boolean
}

async function versionOf(cli: Bytedcli, ref: ChangeRequestRef, signal: AbortSignal): Promise<CliResult<Version>> {
  const result = await cli.json<unknown>(['codebase', 'mr', 'get', changeRequestUrl(ref)], signal)
  if (!result.ok) return result
  if (!isRecord(result.value) || !isRecord(result.value.merge_request)) return failed('Codebase returned no merge request')
  const mr = result.value.merge_request
  const mrId = text(mr.Id)
  const repositoryId = text(mr.TargetRepoId)
  const version = isRecord(result.value.version) ? result.value.version : latestVersion(mr)
  const headSha = text(version?.SourceCommitId)
  const headBranch = text(mr.SourceBranchName)
  const baseBranch = text(mr.TargetBranchName)
  if (mrId === undefined || repositoryId === undefined || headSha === undefined || headBranch === undefined || baseBranch === undefined) {
    return failed('Codebase returned no complete merge request identity, version or branch pair')
  }
  return { ok: true, value: {
    mrId, repositoryId, headSha, headBranch, baseBranch,
    sourceRepoId: text(mr.SourceRepoId), targetRepoId: text(mr.TargetRepoId),
    author: isRecord(mr.CreatedBy) ? text(mr.CreatedBy.Username) : undefined,
    autoMerge: mr.AutoMerge === true,
    canUpdate: isRecord(mr.CurrentUser) && mr.CurrentUser.CanUpdate === true,
    open: text(mr.Status)?.toLowerCase() === 'open',
  } }
}

export async function requestReviews(
  cli: Bytedcli, ref: ChangeRequestRef, request: ForgeReviewersRequest, signal: AbortSignal,
): Promise<ForgeActionFailure | undefined> {
  if (request.reviewers.some(reviewer => reviewer.kind === 'team')) {
    return { code: 'failed', message: 'Codebase reviewer requests accept only users or bots, not teams' }
  }
  const logins = [...new Set(request.reviewers.map(reviewer => reviewer.login.trim()).filter(Boolean))]
  if (logins.length === 0) return { code: 'failed', message: 'No reviewer was named' }
  const args = ['codebase', 'mr', 'reviewer', 'update', changeRequestUrl(ref), '-R', repoPathOf(ref)]
  for (const login of logins) args.push('--add', login)
  const result = await cli.json<unknown>(args, signal)
  return result.ok ? undefined : actionFailure(result.failure)
}

/** Suggestions first, then an exact profile when possible. The CLI offers no general fuzzy user directory search. */
export async function reviewerCandidates(
  cli: Bytedcli, ref: ChangeRequestRef, query: string, signal: AbortSignal,
): Promise<readonly ForgeReviewerCandidate[] | ForgeFailure> {
  const [suggestions, version] = await Promise.all([
    cli.json<unknown>(['codebase', 'mr', 'reviewer', 'suggest', changeRequestUrl(ref)], signal),
    versionOf(cli, ref, signal),
  ])
  if (!suggestions.ok) return forgeFailure(suggestions.failure)
  if (!version.ok) return forgeFailure(version.failure)
  if (!isRecord(suggestions.value)) return { code: 'unavailable', message: 'Codebase returned no reviewer suggestions' }
  const search = query.trim().toLowerCase()
  const author = version.value.author?.toLowerCase()
  const candidates: ForgeReviewerCandidate[] = []
  const seen = new Map<string, ForgeReviewerCandidate>()
  const add = (candidate: ForgeReviewerCandidate): void => {
    const key = candidate.login.toLowerCase()
    if (key === author || (search !== '' && !key.includes(search) && !(candidate.name?.toLowerCase().includes(search) ?? false))) return
    const known = seen.get(key)
    if (known !== undefined) {
      candidates[candidates.indexOf(known)] = {
        ...known, name: candidate.name ?? known.name, avatarUrl: candidate.avatarUrl ?? known.avatarUrl,
      }
      return
    }
    seen.set(key, candidate)
    candidates.push(candidate)
  }
  for (const raw of Array.isArray(suggestions.value.suggested_reviewers) ? suggestions.value.suggested_reviewers : []) {
    if (!isRecord(raw)) continue
    const login = text(raw.username)
    if (login !== undefined) add({ login, name: null, avatarUrl: null, suggested: true })
  }
  if (search !== '' && candidates.length < 20) {
    const exact = await cli.json<unknown>(['codebase', 'user', 'get', query.trim()], signal)
    if (!exact.ok && exact.failure.code !== 'not-found') return forgeFailure(exact.failure)
    if (exact.ok && isRecord(exact.value) && isRecord(exact.value.User)) {
      const user = exact.value.User
      const login = text(user.Username)
      if (login !== undefined) add({
        login,
        name: isRecord(user.DisplayName) ? text(user.DisplayName.Content) ?? null : null,
        avatarUrl: text(user.AvatarURL) ?? null,
        suggested: false,
      })
    }
  }
  return candidates.slice(0, 20)
}

export async function updateBranch(
  cli: Bytedcli, ref: ChangeRequestRef, request: BranchUpdateRequest, signal: AbortSignal,
): Promise<ForgeActionFailure | undefined> {
  if (request.method !== 'rebase') return { code: 'failed', message: 'Codebase updates an MR branch only by rebasing it' }
  const version = await versionOf(cli, ref, signal)
  if (!version.ok) return actionFailure(version.failure)
  const current = version.value
  if (current.headSha.toLowerCase() !== request.headSha.toLowerCase()) {
    return { code: 'stale', message: `The merge request head moved from ${request.headSha} to ${current.headSha}` }
  }
  if (!current.open) return { code: 'failed', message: 'Only an open merge request can update its source branch' }
  if (current.sourceRepoId === undefined || current.targetRepoId === undefined || current.sourceRepoId !== current.targetRepoId) {
    return { code: 'failed', message: 'Codebase could not prove that this MR source branch belongs to its target repository' }
  }
  const result = await cli.json<unknown>([
    'codebase', 'repo', 'branch', 'rebase', '-R', repoPathOf(ref),
    '--branch', current.headBranch, '--base-branch', current.baseBranch, '--yes',
  ], signal)
  return result.ok ? undefined : actionFailure(result.failure)
}

export async function setAutoMerge(
  cli: Bytedcli, ref: ChangeRequestRef, request: AutoMergeRequest, signal: AbortSignal,
): Promise<ForgeActionFailure | undefined> {
  const version = await versionOf(cli, ref, signal)
  if (!version.ok) return actionFailure(version.failure)
  if (request.enabled) {
    if (version.value.headSha.toLowerCase() !== request.headSha.toLowerCase()) {
      return { code: 'stale', message: `The merge request head moved from ${request.headSha} to ${version.value.headSha}` }
    }
    return { code: 'failed', message: 'Codebase AutoMerge has no expected-head condition. Enable it in Codebase.' }
  }
  if (!version.value.autoMerge) return { code: 'failed', message: 'Automatic merge is not enabled for this merge request' }
  if (!version.value.canUpdate) return { code: 'failed', message: 'Codebase did not confirm permission to disable automatic merge' }
  const result = await cli.json<unknown>([
    'codebase', 'batch-update-merge-requests', '--updates-json',
    JSON.stringify([{ RepoId: version.value.repositoryId, Id: version.value.mrId, AutoMerge: false }]),
  ], signal)
  return result.ok ? undefined : actionFailure(result.failure)
}
