import type { ChangeRequestRef, ForgeCommit, ForgeCommitList, ForgeFailure } from '@deepseek-ai/dsh-experimental-forge/types'
import type { Bytedcli, CliResult } from './bytedcli.ts'
import { forgeFailure, unavailable } from './failures.ts'
import { changeRequestUrl, isRecord, latestVersion, type JsonRecord } from './mapping.ts'
import { buildPatch } from './patch.ts'

const PAGE_SIZE = 100

export interface CommitVersion {
  readonly repositoryId: string
  readonly headSha: string
  readonly baseSha: string
  readonly expectedCommits?: number
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function unexpected<T>(message: string): CliResult<T> {
  return { ok: false, failure: unavailable(message) }
}

function currentVersion(value: unknown): JsonRecord | undefined {
  if (!isRecord(value) || !isRecord(value.merge_request)) return undefined
  return isRecord(value.version) ? value.version : latestVersion(value.merge_request)
}

interface PositionedCommit {
  readonly position: number
  readonly commit: ForgeCommit
}

function isFailure(value: ForgeCommit[] | ForgeFailure): value is ForgeFailure {
  return !Array.isArray(value)
}

/** Read an MR's commits by its recorded merge base and head, then verify the MR did not move while paging. */
export async function readCommits(
  cli: Bytedcli, ref: ChangeRequestRef, version: CommitVersion, signal: AbortSignal, limit = 250,
): Promise<ForgeCommitList | ForgeFailure> {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('dsh-forge-codebase: the commit limit must be positive')
  const pages = new Map<number, ForgeCommit[]>()
  const positions: PositionedCommit[] = []
  const seen = new Set<string>()
  const readPage = async (page: number): Promise<ForgeCommit[] | ForgeFailure> => {
    const cached = pages.get(page)
    if (cached !== undefined) return cached
    const result = await cli.json<unknown>([
      'codebase', 'commit', 'list', '--repo-id', version.repositoryId,
      '--base', version.baseSha, '--target', version.headSha,
      '--page', String(page), '--page-size', String(PAGE_SIZE),
    ], signal)
    if (!result.ok) return forgeFailure(result.failure)
    if (!isRecord(result.value) || !Array.isArray(result.value.commits)
      || count(result.value.page_number) !== page || count(result.value.page_size) !== PAGE_SIZE) {
      return { code: 'unavailable', message: 'Codebase returned an inconsistent commit page' }
    }
    const commits: ForgeCommit[] = []
    for (const raw of result.value.commits) {
      if (!isRecord(raw)) return { code: 'unavailable', message: 'Codebase returned an invalid commit' }
      const sha = text(raw.Id)
      const title = text(raw.Title)
      const authoredAt = isRecord(raw.Author) ? text(raw.Author.Date) : undefined
      if (sha === undefined || title === undefined || authoredAt === undefined || !Array.isArray(raw.Parents)
        || raw.Parents.some(parent => text(parent) === undefined)) {
        return { code: 'unavailable', message: 'Codebase returned incomplete commit metadata' }
      }
      if (seen.has(sha)) return { code: 'unavailable', message: 'Codebase commit pagination returned a duplicate commit' }
      seen.add(sha)
      commits.push({
        sha, title, parent: text(raw.Parents[0]) ?? null, authoredAt,
        author: isRecord(raw.Author) ? text(raw.Author.Name) ?? text(raw.Author.Email) ?? null : null,
      })
    }
    pages.set(page, commits)
    return commits
  }

  const first = await readPage(1)
  if (isFailure(first)) return first
  if (first.length > 0 && first[0]!.sha.toLowerCase() !== version.headSha.toLowerCase()) {
    return { code: 'stale', message: 'The merge request head differs from the commit range' }
  }
  let total = version.expectedCommits
  if (total !== undefined && total !== first.length && first.length < PAGE_SIZE) {
    return { code: 'unavailable', message: 'The merge request commit count does not match its versions' }
  }
  if (total !== undefined && total > 0 && first.length === 0) return { code: 'unavailable', message: 'Codebase returned no MR commits' }
  if (total === undefined) {
    let page = 2
    let current: ForgeCommit[] | ForgeFailure = first
    while (current.length === PAGE_SIZE) {
      current = await readPage(page)
      if (isFailure(current)) return current
      page += 1
    }
    total = [...pages.values()].reduce((sum, entries) => sum + entries.length, 0)
  } else {
    for (let page = 1; (page - 1) * PAGE_SIZE < total; page += 1) {
      const entries = await readPage(page)
      if (isFailure(entries)) return entries
      if (entries.length !== Math.min(PAGE_SIZE, total - (page - 1) * PAGE_SIZE)) {
        return { code: 'unavailable', message: 'Codebase commit pagination stopped before the reported total' }
      }
    }
  }
  for (const [page, entries] of pages) {
    entries.forEach((commit, index) => positions.push({ position: (page - 1) * PAGE_SIZE + index, commit }))
  }
  positions.sort((left, right) => left.position - right.position)
  if (positions.length !== total) return { code: 'unavailable', message: 'Codebase changed the MR commits while they were read' }
  const oldest = positions.slice(-Math.min(limit, total)).map(entry => entry.commit).reverse()

  const current = await cli.json<unknown>(['codebase', 'mr', 'get', changeRequestUrl(ref)], signal)
  if (!current.ok) return forgeFailure(current.failure)
  if (!isRecord(current.value) || !isRecord(current.value.merge_request)) return { code: 'unavailable', message: 'Codebase returned no merge request after listing commits' }
  const mr = current.value.merge_request
  const latest = currentVersion(current.value)
  const currentCount = count(mr.CommitsCount)
  if (text(latest?.SourceCommitId)?.toLowerCase() !== version.headSha.toLowerCase()
    || text(latest?.BaseCommitId)?.toLowerCase() !== version.baseSha.toLowerCase()
    || (text(mr.TargetRepoId) !== undefined && text(mr.TargetRepoId) !== version.repositoryId)
    || (currentCount !== undefined && currentCount !== total)) {
    return { code: 'stale', message: 'The merge request version changed while its commits were read' }
  }
  return { headSha: version.headSha, commits: oldest, truncated: total > oldest.length }
}

/** Read an exact two-commit patch through the raw content endpoint; the statistics-only compare command is not enough. */
export async function compareCommits(
  cli: Bytedcli, repositoryId: string, baseSha: string, headSha: string, signal: AbortSignal,
): Promise<string | ForgeFailure> {
  const result = await cli.raw<unknown>([
    'ListDiffFileContents', '-f', `RepoId=${repositoryId}`,
    '-F', `FromCommit=${baseSha}`, '-F', `ToCommit=${headSha}`,
    '-F', 'IsStraight=true', '-F', 'Context=3',
  ], signal)
  if (!result.ok) return forgeFailure(result.failure)
  const response = isRecord(result.value) ? result.value.Result : undefined
  if (!isRecord(response) || !Array.isArray(response.Files)) return { code: 'unavailable', message: 'Codebase returned no comparison files' }
  for (const file of response.Files) {
    if (!isRecord(file) || text(file.FromCommit)?.toLowerCase() !== baseSha.toLowerCase()
      || text(file.ToCommit)?.toLowerCase() !== headSha.toLowerCase()) {
      return { code: 'unavailable', message: 'Codebase returned a comparison for different commits' }
    }
    if (file.TooLarge === true || file.Truncated === true) return { code: 'too-large', message: 'Codebase truncated the comparison' }
    if (file.IsBinary !== true && typeof file.RawPatch !== 'string') return { code: 'unavailable', message: 'Codebase omitted a file patch from the comparison' }
  }
  const built = buildPatch({ files: response.Files })
  return built.kind === 'patch' ? built.patch : {
    code: built.reason === 'too-large' ? 'too-large' : 'unavailable', message: built.message,
  }
}
