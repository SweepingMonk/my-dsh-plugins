import type { ChangeRequestRef, ForgeActionFailure, ForgeCheckId, ForgeRerunRequest } from '@deepseek-ai/dsh-experimental-forge/types'
import type { Bytedcli, CliResult } from './bytedcli.ts'
import { actionFailure, unavailable } from './failures.ts'
import { isRecord, latestVersion, repoPathOf, type JsonRecord } from './mapping.ts'

const PAGE_SIZE = 100

export interface CompleteChecks {
  readonly headSha: string
  readonly repositoryId: string
  readonly items: readonly JsonRecord[]
  readonly unknownCount: number
}

export interface CheckIdentity {
  readonly repositoryId: string
  readonly mrId: string
  readonly headSha: string
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function integer(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function failed<T>(message: string): CliResult<T> {
  return { ok: false, failure: unavailable(message) }
}

async function headOf(cli: Bytedcli, ref: ChangeRequestRef, repositoryId: string, signal: AbortSignal): Promise<CliResult<CheckIdentity>> {
  const response = await cli.raw<unknown>([
    'GetMergeRequest', '-f', `RepoId=${repositoryId}`, '-F', `Number=${ref.number}`,
    '-F', 'Selector={"Branch":true,"Version":true}',
  ], signal)
  if (!response.ok) return response
  if (!isRecord(response.value) || !isRecord(response.value.Result) || !isRecord(response.value.Result.MergeRequest)) {
    return failed('Codebase returned no merge request for the check read')
  }
  const mr = response.value.Result.MergeRequest
  const mrId = text(mr.Id)
  const branch = isRecord(mr.SourceBranch) && isRecord(mr.SourceBranch.Commit) ? text(mr.SourceBranch.Commit.Id) : undefined
  const headSha = branch ?? text(latestVersion(mr)?.SourceCommitId)
  if (mrId === undefined || headSha === undefined) return failed('Codebase named no internal merge request ID or head for checks')
  return { ok: true, value: { repositoryId, mrId, headSha } }
}

async function findHead(cli: Bytedcli, ref: ChangeRequestRef, signal: AbortSignal): Promise<CliResult<CheckIdentity>> {
  const repository = await cli.raw<unknown>(['GetRepository', '-f', `Path=${repoPathOf(ref)}`], signal)
  if (!repository.ok) return repository
  const repositoryId = isRecord(repository.value) && isRecord(repository.value.Result)
    && isRecord(repository.value.Result.Repository) ? text(repository.value.Result.Repository.Id) : undefined
  if (repositoryId === undefined) return failed('Codebase returned no repository ID for the check read')
  return await headOf(cli, ref, repositoryId, signal)
}

function isPending(item: JsonRecord): boolean {
  const status = text(item.Status)?.toLowerCase()
  return status !== 'completed' && status !== 'complete' && status !== 'finished'
}

function isFailure(item: JsonRecord): boolean {
  return ['failed', 'failure', 'cancelled', 'canceled', 'error', 'timed_out'].includes(text(item.Conclusion)?.toLowerCase() ?? '')
}

function isPassed(item: JsonRecord): boolean {
  return ['success', 'succeeded', 'passed', 'neutral', 'skipped'].includes(text(item.Conclusion)?.toLowerCase() ?? '')
}

/** The check run and operation IDs a snapshot names for a rerun; no equivalent exists for Refresh or Cancel. */
export function checkRunRerunIdentity(item: JsonRecord): { readonly checkRunId: string; readonly operationId: string } | undefined {
  const checkRunId = text(item.Id)
  if (checkRunId === undefined || !Array.isArray(item.Operations)) return undefined
  for (const raw of item.Operations) {
    if (!isRecord(raw)) continue
    const operationId = text(raw.Id)
    const label = text(raw.Label)?.toLowerCase().replaceAll('_', '-')
    if (operationId !== undefined && (label === 're-run' || label === 'rerun' || label === 'retry')) return { checkRunId, operationId }
  }
  return undefined
}

export function checkRunRerunKey(item: JsonRecord): ForgeCheckId | null {
  const identity = checkRunRerunIdentity(item)
  return identity === undefined ? null : JSON.stringify([identity.checkRunId, identity.operationId]) as ForgeCheckId
}

/** Read all checks of one MR at one head. The raw endpoint, unlike `mr status`, has no tolerant page cap. */
export async function readCompleteChecks(
  cli: Bytedcli, ref: ChangeRequestRef, expectedHeadSha: string | undefined, signal: AbortSignal,
  identity?: Promise<CliResult<CheckIdentity>>,
): Promise<CliResult<CompleteChecks>> {
  const first = identity === undefined ? await findHead(cli, ref, signal) : await identity
  signal.throwIfAborted()
  if (!first.ok) return first
  const head = first.value
  if (expectedHeadSha !== undefined && head.headSha.toLowerCase() !== expectedHeadSha.toLowerCase()) {
    return failed(`The merge request head moved from ${expectedHeadSha} to ${head.headSha}`)
  }
  const items: JsonRecord[] = []
  const seen = new Set<string>()
  let expectedTotal: number | undefined
  let page = 1
  for (;;) {
    const response = await cli.raw<unknown>([
      'ListCheckRuns', '-f', `RepoId=${head.repositoryId}`, '-f', `MergeRequestId=${head.mrId}`,
      '-f', `CommitId=${head.headSha}`, '-F', `PageNumber=${page}`, '-F', `PageSize=${PAGE_SIZE}`,
    ], signal)
    if (!response.ok) return response
    const result = isRecord(response.value) ? response.value.Result : undefined
    if (!isRecord(result) || !Array.isArray(result.CheckRuns)) return failed('Codebase returned no check run page')
    const total = integer(result.TotalCount)
    if (integer(result.PageNumber) !== page || integer(result.PageSize) !== PAGE_SIZE || total === undefined) {
      return failed('Codebase returned an inconsistent check run page')
    }
    if (expectedTotal === undefined) expectedTotal = total
    else if (expectedTotal !== total) return failed('The check run count changed while its pages were read')
    for (const raw of result.CheckRuns) {
      if (!isRecord(raw)) return failed('Codebase returned an invalid check run')
      const id = text(raw.Id)
      const commit = text(raw.CommitId)
      if (id === undefined || text(raw.Name) === undefined || commit?.toLowerCase() !== head.headSha.toLowerCase()) {
        return failed('Codebase returned a check run for another MR head or without an identity')
      }
      if (seen.has(id)) return failed('Codebase check run pagination returned a duplicate ID')
      seen.add(id)
      items.push(raw)
    }
    if (items.length > expectedTotal || (items.length < expectedTotal && result.CheckRuns.length < PAGE_SIZE)) {
      return failed('Codebase check run pagination stopped before the reported total')
    }
    if (items.length === expectedTotal) break
    page += 1
  }
  const last = await headOf(cli, ref, head.repositoryId, signal)
  if (!last.ok) return last
  if (last.value.mrId !== head.mrId || last.value.headSha.toLowerCase() !== head.headSha.toLowerCase()) {
    return failed('The merge request head or internal ID changed while its checks were read')
  }
  const unknownCount = items.filter(item => !isPending(item) && !isFailure(item) && !isPassed(item)).length
  return { ok: true, value: { headSha: head.headSha, repositoryId: head.repositoryId, items, unknownCount } }
}

/** Rerun only current failed checks whose own app exposes a rerun operation. Every operation is sent at most once. */
export async function rerunChecks(
  cli: Bytedcli, ref: ChangeRequestRef, request: ForgeRerunRequest, signal: AbortSignal,
): Promise<ForgeActionFailure | undefined> {
  const read = await readCompleteChecks(cli, ref, undefined, signal)
  if (!read.ok) return actionFailure(read.failure)
  if (read.value.headSha.toLowerCase() !== request.headSha.toLowerCase()) {
    return { code: 'stale', message: `The merge request head moved from ${request.headSha} to ${read.value.headSha}` }
  }
  const failedGroups = new Map<string, { readonly checkRunId: string; readonly operationId: string }>()
  const pending = new Set<string>()
  for (const item of read.value.items) {
    const identity = checkRunRerunIdentity(item)
    if (identity === undefined) continue
    const key = JSON.stringify([identity.checkRunId, identity.operationId])
    if (isFailure(item)) failedGroups.set(key, identity)
    else if (isPending(item)) pending.add(key)
  }
  const eligible = [...failedGroups].filter(([key]) => !pending.has(key)).map(([, identity]) => identity)
  if (eligible.length === 0) return { code: 'failed', message: 'No failed Codebase check with a rerun operation is ready on this head' }
  let accepted = 0
  for (const identity of eligible) {
    const result = await cli.json<unknown>([
      'codebase', 'checks', 'operate', '--repo-id', read.value.repositoryId,
      '--check-run-id', identity.checkRunId, '--operation-id', identity.operationId,
    ], signal)
    if (result.ok && isRecord(result.value) && result.value.success === true) {
      accepted += 1
      continue
    }
    const failure = result.ok
      ? unavailable(`Codebase did not confirm the rerun of check ${identity.checkRunId}`)
      : result.failure
    return { code: accepted > 0 ? 'unknown' : actionFailure(failure).code,
      message: `${failure.message}${accepted > 0 ? `; ${accepted} rerun${accepted === 1 ? ' was' : 's were'} accepted, so reconcile them before retrying` : ''}` }
  }
  return undefined
}
