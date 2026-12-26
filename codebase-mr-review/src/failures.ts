import type { ForgeActionFailure, ForgeFailure, ForgeReviewWriteResult } from '@deepseek-ai/dsh-experimental-forge/types'
import type { CliFailure } from './bytedcli.ts'

export function forgeFailure(failure: CliFailure): ForgeFailure {
  const code = failure.code === 'missing' ? 'tool-missing'
    : failure.code === 'timeout' ? 'unavailable' : failure.code
  return { code, message: failure.message }
}

export function actionFailure(failure: CliFailure): ForgeActionFailure {
  if (failure.code === 'unauthenticated') return { code: 'unauthenticated', message: failure.message }
  if (failure.unknown || failure.code === 'timeout') return { code: 'unknown', message: failure.message }
  return { code: 'failed', message: failure.message }
}

export function reviewFailure(failure: CliFailure): Extract<ForgeReviewWriteResult, { readonly ok: false }> {
  return { ok: false, code: actionFailure(failure).code === 'unknown' ? 'unknown' : 'failed', message: failure.message }
}

export function unavailable(message: string): CliFailure {
  return { code: 'unavailable', message, unknown: false }
}
