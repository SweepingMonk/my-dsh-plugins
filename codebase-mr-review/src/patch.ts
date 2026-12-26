/** Turn per-file `mr diff` or `ListDiffFileContents` RawPatch output into one Git-style unified patch. */

import { isRecord } from './mapping.ts'

export interface BuiltPatch {
  readonly kind: 'patch'
  readonly patch: string
  /** Number of files the patch describes, including binary and mode-only files. */
  readonly files: number
}

export interface PatchFailure {
  readonly kind: 'failure'
  readonly reason: 'too-large' | 'invalid'
  readonly message: string
}

export type PatchResult = BuiltPatch | PatchFailure

function changeKind(value: unknown): 'added' | 'deleted' | 'renamed' | 'modified' {
  const type = typeof value === 'string' ? value.toLowerCase() : ''
  if (type.includes('add') || type.includes('new') || type.includes('create')) return 'added'
  if (type.includes('delete') || type.includes('remove')) return 'deleted'
  if (type.includes('rename') || type.includes('move')) return 'renamed'
  return 'modified'
}

function modeOf(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value.toString(8)
  if (typeof value === 'string' && /^[0-7]{6}$/.test(value)) return value
  return '100644'
}

/**
 * Build one unified patch from the `files` of `bytedcli codebase mr diff --json` (`data` of the envelope).
 *
 * Any file the CLI marked as truncated or too large makes the whole read fail: a partial patch would silently hide
 * code from the reviewer.
 */
export function buildPatch(data: unknown): PatchResult {
  if (!isRecord(data) || !Array.isArray(data.files)) {
    return { kind: 'failure', reason: 'invalid', message: 'bytedcli mr diff returned no files array' }
  }
  const chunks: string[] = []
  let files = 0
  for (const raw of data.files) {
    if (!isRecord(raw)) continue
    const path = typeof raw.Path === 'string' ? raw.Path : ''
    const from = typeof raw.FromPath === 'string' && raw.FromPath !== '' ? raw.FromPath : path
    const to = typeof raw.ToPath === 'string' && raw.ToPath !== '' ? raw.ToPath : path
    if (path === '' || from === '' || to === '') {
      return { kind: 'failure', reason: 'invalid', message: 'bytedcli mr diff returned a file without paths' }
    }
    if (raw.TooLarge === true || raw.Truncated === true) {
      return { kind: 'failure', reason: 'too-large', message: `bytedcli truncated the diff for ${path}` }
    }
    files += 1
    const kind = changeKind(raw.ChangeType)
    const rawPatch = typeof raw.RawPatch === 'string' ? raw.RawPatch : ''
    const lines: string[] = [`diff --git a/${from} b/${to}`]
    const fromMode = modeOf(raw.FromMode)
    const toMode = modeOf(raw.ToMode)
    if (kind === 'added') lines.push(`new file mode ${toMode}`)
    else if (kind === 'deleted') lines.push(`deleted file mode ${fromMode}`)
    else {
      if (kind === 'renamed') lines.push(`rename from ${from}`, `rename to ${to}`)
      if (fromMode !== toMode) lines.push(`old mode ${fromMode}`, `new mode ${toMode}`)
    }
    if (raw.IsBinary === true) {
      lines.push(`Binary files a/${from} and b/${to} differ`)
    } else {
      if (kind === 'added') lines.push('--- /dev/null', `+++ b/${to}`)
      else if (kind === 'deleted') lines.push(`--- a/${from}`, '+++ /dev/null')
      else lines.push(`--- a/${from}`, `+++ b/${to}`)
      if (rawPatch !== '') {
        lines.push(rawPatch.endsWith('\n') ? rawPatch.slice(0, -1) : rawPatch)
      }
    }
    chunks.push(lines.join('\n'))
  }
  return { kind: 'patch', patch: chunks.length === 0 ? '' : `${chunks.join('\n')}\n`, files }
}
