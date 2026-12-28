import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkRunRerunKey, readCompleteChecks, rerunChecks, type CheckIdentity } from '../src/checks.ts'
import type { Bytedcli } from '../src/bytedcli.ts'
import type { CliResult } from '../src/bytedcli.ts'
import type { ChangeRequestRef } from '@deepseek-ai/dsh-experimental-forge/types'

const ref: ChangeRequestRef = {
  repository: { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' }, number: 42,
}
const HEAD = '0123456789012345678901234567890123456789'

const IDENTITY: CheckIdentity = { repositoryId: 'repo-1', mrId: 'mr-1', headSha: HEAD }

function ok<T>(value: unknown): CliResult<T> { return { ok: true, value: value as T } }
function fail<T>(message: string): CliResult<T> { return { ok: false, failure: { code: 'unavailable', message, unknown: false } } }

interface Fixture {
  readonly cli: Bytedcli
  readonly calls: string[][]
  readonly operations: string[][]
}

function harness(runs: (page: number) => unknown, options: { head?: string; failOperation?: number } = {}): Fixture {
  const calls: string[][] = []
  const operations: string[][] = []
  let operated = 0
  const head = options.head ?? HEAD
  const cli: Bytedcli = {
    raw: async (args, _signal) => {
      calls.push([...args])
      switch (args[0]) {
        case 'GetRepository': return ok({ Result: { Repository: { Id: 'repo-1' } } })
        case 'GetMergeRequest': return ok({ Result: { MergeRequest: { Id: 'mr-1', SourceBranch: { Commit: { Id: head } } } } })
        case 'ListCheckRuns': {
          const selected = Number(args.find(arg => arg.startsWith('PageNumber='))!.slice('PageNumber='.length))
          return ok({ Result: runs(selected) })
        }
        default: throw new Error(`unexpected raw command: ${args.join(' ')}`)
      }
    },
    json: async (args, _signal) => {
      operations.push([...args])
      operated += 1
      if (options.failOperation === operated) return fail('refused')
      return ok({ success: true })
    },
  }
  return { cli, calls, operations }
}

function check(id: string, conclusion = 'succeeded', status = 'completed', label = 'Rerun') {
  return { Id: id, Name: id, Status: status, Conclusion: conclusion, CommitId: HEAD,
    Operations: label === '' ? [] : [{ Id: 're-run', Label: label }] }
}

function page(number: number, total: number, items: unknown[]) {
  return { PageNumber: number, PageSize: 100, TotalCount: total, CheckRuns: items }
}

test('complete checks read every page and revalidate the MR head', async () => {
  const { cli, calls } = harness(pageNumber => page(pageNumber, 101,
    Array.from({ length: pageNumber === 1 ? 100 : 1 }, (_, index) => check(`check-${pageNumber}-${index}`,
      pageNumber === 2 ? null as never : 'succeeded'))))
  const result = await readCompleteChecks(cli, ref, HEAD, new AbortController().signal)
  assert.equal(result.ok, true)
  assert.equal(result.ok && result.value.items.length, 101)
  assert.equal(result.ok && result.value.unknownCount, 1)
  assert.equal(calls.filter(args => args[0] === 'ListCheckRuns').length, 2)
  assert.deepEqual(calls.map(args => args[0]), [
    'GetRepository', 'GetMergeRequest', 'ListCheckRuns', 'ListCheckRuns', 'GetMergeRequest',
  ])
  const list = calls.find(args => args[0] === 'ListCheckRuns')!
  assert.ok(list.includes('MergeRequestId=mr-1') && list.includes(`CommitId=${HEAD}`))
})

test('a preloaded identity skips repository and initial MR reads but still revalidates the head', async () => {
  const { cli, calls } = harness(() => page(1, 1, [check('one')]))
  const result = await readCompleteChecks(
    cli, ref, HEAD, new AbortController().signal, Promise.resolve(ok<CheckIdentity>(IDENTITY)),
  )
  assert.equal(result.ok, true)
  assert.deepEqual(calls.map(args => args[0]), ['ListCheckRuns', 'GetMergeRequest'])
})

test('a failed preloaded identity is returned without starting API reads', async () => {
  const identity = fail<CheckIdentity>('preloaded identity failed')
  const { cli, calls } = harness(() => page(1, 0, []))
  const result = await readCompleteChecks(
    cli, ref, HEAD, new AbortController().signal, Promise.resolve(identity),
  )
  assert.deepEqual(result, identity)
  assert.deepEqual(calls, [])
})

test('a preloaded identity preserves the expected-head guard without starting API reads', async () => {
  const { cli, calls } = harness(() => page(1, 0, []))
  const result = await readCompleteChecks(
    cli, ref, 'another-head', new AbortController().signal, Promise.resolve(ok<CheckIdentity>(IDENTITY)),
  )
  assert.equal(result.ok, false)
  assert.match(!result.ok ? result.failure.message : '', /another-head/)
  assert.deepEqual(calls, [])
})

test('a preloaded identity preserves pagination truncation and duplicate guards', async () => {
  for (const fixture of [
    harness(() => page(1, 2, [check('one')])),
    harness(() => page(1, 2, [check('one'), check('one')])),
  ]) {
    const result = await readCompleteChecks(
      fixture.cli, ref, HEAD, new AbortController().signal, Promise.resolve(ok<CheckIdentity>(IDENTITY)),
    )
    assert.equal(result.ok, false)
  }
})

test('a moved head is still rejected after reading with a preloaded identity', async () => {
  const { cli, calls } = harness(() => page(1, 1, [check('one')]), { head: 'another-head' })
  const result = await readCompleteChecks(
    cli, ref, HEAD, new AbortController().signal, Promise.resolve(ok<CheckIdentity>(IDENTITY)),
  )
  assert.equal(result.ok, false)
  assert.deepEqual(calls.map(args => args[0]), ['ListCheckRuns', 'GetMergeRequest'])
})

test('caller cancellation is preserved with a preloaded identity', async () => {
  const { cli, calls } = harness(() => page(1, 0, []))
  const controller = new AbortController()
  controller.abort(new Error('cancel checks'))
  await assert.rejects(readCompleteChecks(
    cli, ref, HEAD, controller.signal, Promise.resolve(ok<CheckIdentity>(IDENTITY)),
  ), /cancel checks/)
  assert.deepEqual(calls, [])
})

test('complete checks reject truncation, duplication and a moved head', async () => {
  for (const fixture of [
    harness(() => page(1, 2, [check('one')])),
    harness(() => page(1, 2, [check('one'), check('one')])),
    harness(() => page(1, 2, [check('one'), check('two')]), { head: 'another-head' }),
  ]) {
    const result = await readCompleteChecks(fixture.cli, ref, HEAD, new AbortController().signal)
    assert.equal(result.ok, false)
  }
})

test('rerun chooses only failed checks with their own rerun operation', async () => {
  const source = [
    check('pending', null as never, 'in_progress'), check('failed', 'failed', 'completed', 'Cancel'),
    check('rerun', 'failed'), check('success', 'succeeded'),
  ]
  const { cli, operations } = harness(() => page(1, source.length, source))
  const result = await rerunChecks(cli, ref, { headSha: HEAD }, new AbortController().signal)
  assert.equal(result, undefined)
  assert.equal(operations.length, 1)
  assert.deepEqual(operations[0]?.slice(2),
    ['operate', '--repo-id', 'repo-1', '--check-run-id', 'rerun', '--operation-id', 're-run'])
  assert.equal(checkRunRerunKey(source[1]), null)
  assert.equal(checkRunRerunKey(source[2]), JSON.stringify(['rerun', 're-run']))
})

test('rerun reports partial acceptance as unknown and never retries', async () => {
  const source = [check('first', 'failed'), check('second', 'failed')]
  const { cli, operations } = harness(() => page(1, 2, source), { failOperation: 2 })
  const result = await rerunChecks(cli, ref, { headSha: HEAD }, new AbortController().signal)
  assert.equal(result?.code, 'unknown')
  assert.match(result?.message ?? '', /1 rerun was accepted/)
  assert.equal(operations.length, 2)
})

test('rerun treats warning as a failed check rather than an unknown conclusion', async () => {
  const source = [check('warning', 'warning'), check('success', 'succeeded')]
  const { cli, operations } = harness(() => page(1, source.length, source))
  const read = await readCompleteChecks(cli, ref, HEAD, new AbortController().signal)
  assert.equal(read.ok && read.value.unknownCount, 0)
  const result = await rerunChecks(cli, ref, { headSha: HEAD }, new AbortController().signal)
  assert.equal(result, undefined)
  assert.deepEqual(operations.map(args => args.slice(2)), [
    ['operate', '--repo-id', 'repo-1', '--check-run-id', 'warning', '--operation-id', 're-run'],
  ])
})
